import { database } from "../../core/Database.js";
import { OBJECT_STORES } from "../../core/ObjectStores.js";
import { eventBus } from "../../core/EventBus.js";
import { EVENTS } from "../../core/Events.js";
import MapSettings from "../../core/MapSettings.js";
import { GENERATION_COLORS } from "../../core/GenerationColors.js";
import { VOLTAGE_COLORS } from "../../core/VoltageColors.js";
//------------------------------------------------------------------------------------
/**
 * Facade for the mapping library. Provides an API for web map CRUD operations.
 * @extends HTMLElement
 */
//------------------------------------------------------------------------------------
export default class Map extends HTMLElement {
    /** @type {maplibregl.Map} */ #webmap;
    /** @type {MapSettings} */ #mapSettings;
    /** @type {maplibregl.Marker} */ #activeMarker;
    /** @type {Set} */ #boundEventLayers = new Set();

    constructor() {
        super();
        eventBus.on(EVENTS.COLOR_SCHEME_UPDATED, () => this.#handleUpdatedColorScheme());
        eventBus.on(EVENTS.MAP_SETTINGS_UPDATED, (event) => this.#handleUpdatedMapSettings(event));
        eventBus.on(EVENTS.MAP_SEARCH_INITIATED, (event) => this.#handleSearchQuery(event));
        eventBus.on(EVENTS.MARKER_PANEL_CLOSED, () => this.#handleMarkerPanelClosed());
        eventBus.on(EVENTS.DATABASE_MUTATION, (event) => this.#handleDatabaseMutation(event));
    }

    connectedCallback() {
        this.classList.add('map');
        this.#createMap();
        this.classList.remove('maplibregl-map');
    }

    /**
     * Instantiates the web map. 
     * @returns {void}
     */
    #createMap() {
        const mapCenter = [134, -28];
        const zoomLevel = 4;

        this.#webmap = new maplibregl.Map({
            style: this.#determineMapStyle(),
            center: mapCenter,
            zoom: zoomLevel,
            container: this,
            attributionControl: false,
        });
    }

    /**
     * Determines the appropriate map style JSON path based on the user's color scheme preference
     * or the browser's default theme.
     * @returns {string} The URL/path to the map style JSON file.
     */
    #determineMapStyle() {
        const darkStyle = "./themes/dark.json";
        const lightStyle = "./themes/bright.json";

        const userColorSchemePreference = document.querySelector('meta[name="color-scheme"]')?.getAttribute('content');

        if (userColorSchemePreference === "dark") {
            return darkStyle;
        }
        else if (userColorSchemePreference === "light") {
            return lightStyle;
        }

        // User color scheme preference = auto, browser chooses the theme.
        const browserPrefersDarkTheme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;

        if (browserPrefersDarkTheme) {
            return darkStyle;
        }
        else {
            return lightStyle;
        }
    }

    /**
     * Accepts the new MapSettings event payload and then rerenders the map.
     * @param {Event} event Map settings updated by ControlPanel.
     */
    #handleUpdatedMapSettings(event) {
        const updatedMapSettings = event.detail;

        if (!(updatedMapSettings instanceof MapSettings)) {
            console.warn("Map was provided with an invalid MapSettings object.");
            return;
        }

        this.#mapSettings = updatedMapSettings;
        this.#syncMapWithDatabase();
    }

    /**
     * Reacts to the updated color scheme by setting a new map style. Then rerenders the map.
     * @returns {void}
     */
    #handleUpdatedColorScheme() {
        const mapStyle = this.#determineMapStyle();

        this.#webmap.setStyle(mapStyle);

        // If the map hasn't been rendered yet, don't bother rerendering.
        if (!this.#mapSettings) {
            return;
        }

        // Setting the map style refreshes the map, removing any rendered map data.
        // Listen for the map to finish and then rerender.
        this.#webmap.once('idle', () => {
            this.#syncMapWithDatabase();
        });
    }

    /**
     * Syncs the map with the updated database.
     * @param {Event} event Database added or deleted a layer.
     * @returns {void}
     */
    #handleDatabaseMutation(event) {
        if (!this.#mapSettings) {
            return;
        }

        this.#syncMapWithDatabase();
    }

    /**
     * Handles a search query by searching the raw GeoJSON data in the database.
     * This ensures we can find and fly to features even if they are currently off-screen.
     * @param {Event} event The event containing the search query.
     */
    async #handleSearchQuery(event) {
        const query = event.detail;

        if (!query) {
            console.warn('Search failed: invalid search query.');
            return;
        }

        // We are only searching for spatial layers by ID and no other features.
        // Assumption: The first property is a uniqe ID.

        const queryString = String(query);

        try {
            // The map is only capable of finding points that are currently rendered on the map.
            // By querying the database, we can find any marker regardless of if it is rendered.
            const spatialLayers = await database.getAll(OBJECT_STORES.SPATIAL_LAYERS);

            for (const layer of spatialLayers) {
                const features = layer.data?.features;

                if (!features) {
                    continue;
                }

                const targetFeature = features.find(feature => {
                    // Only search for points
                    if (feature.geometry?.type !== 'Point') {
                        return false;
                    }

                    // Check the first property in the properties object dynamically
                    if (feature.properties) {
                        const propertyKeys = Object.keys(feature.properties);

                        if (propertyKeys.length > 0) {
                            const firstKey = propertyKeys[0];

                            return String(feature.properties[firstKey]) === queryString;
                        }
                    }
                    
                    return false;
                });

                if (targetFeature) {
                    this.#selectPoint(targetFeature, true);
                    return;
                }
            }

            eventBus.emit(EVENTS.SYSTEM_MESSAGE_GENERATED, `Search failed. Node with key: "${query}" not found.`);
            console.warn(`Search failed. Node with key: ${query} not found.`);
        } 
        catch (error) {
            console.error('Encountered an error while searching the database:', error);
        }
    }

    /**
     * Removes the active marker when the marker panel is closed
     * @returns {void}
     */
    #handleMarkerPanelClosed() {
        if (this.#activeMarker) {
            this.#activeMarker.remove();
        }
    }

    /**
     * Orchestrates the synchronization of spatial layers between IndexedDB and the web map.
     * @returns {Promise<void>}
     */
    async #syncMapWithDatabase() {
        try {
            const layers = await database.getAll(OBJECT_STORES.SPATIAL_LAYERS);

            // Remove anything on the map that is no longer in the DB
            this.#removeDeletedMapLayers(layers);

            // Handle empty state
            if (layers.length === 0) {
                eventBus.emit(EVENTS.SYSTEM_MESSAGE_GENERATED, "No spatial layers found in the Database.");
                console.warn(`No spatial layers found in the database. Map cleared.`);
                return;
            }

            // Filter point features first so utility connections can be checked against them.
            const visiblePointIds = this.#collectVisiblePointIds(layers);

            // Add or update the valid layers
            this.#upsertMapLayers(layers, visiblePointIds);
        } 
        catch (error) {
            console.error('Encountered an error when syncing spatial layers:', error);
        }
    }

    /**
     * Removes map layers and sources that do not exist in the provided database data.
     * @param {Array} databaseLayers The current layers fetched from IndexedDB.
     */
    #removeDeletedMapLayers(databaseLayers) {
        const currentStyle = this.#webmap.getStyle();

        if (!currentStyle || !currentStyle.layers) {
            return;
        }

        const validLayerKeys = new Set(databaseLayers.map(layer => layer.id));

        for (const mapLayer of currentStyle.layers) {
            if (mapLayer.id.startsWith('layer-')) {
                const layerKey = mapLayer.id.replace('layer-', '');

                if (!validLayerKeys.has(layerKey)) {
                    this.#webmap.removeLayer(mapLayer.id);

                    const sourceId = `source-${layerKey}`;

                    if (this.#webmap.getSource(sourceId)) {
                        this.#webmap.removeSource(sourceId);
                    }
                }
            }
        }
    }

    /**
     * Iterates through database layers to either update existing map sources or create new ones.
     * @param {Array} databaseLayers The current layers fetched from IndexedDB.
     */
    #upsertMapLayers(databaseLayers, visiblePointIds) {
        for (const layer of databaseLayers) {
            if (layer.data == null) {
                console.warn(`Skipping layer ${layer.id}: No geojson found in database object`);
                continue;
            }

            this.#renderOrUpdateSingleLayer(layer.id, layer.data, visiblePointIds);
        }
    }

    /**
     * Determines if a layer should be rendered based on current MapSettings.
     * @param {string} geometryType The GeoJSON geometry type.
     * @returns {boolean}
     */
    #shouldRenderLayerByGeometryType(geometryType) {
        // If settings haven't loaded yet, default to rendering everything
        if (!this.#mapSettings) {
            return true;
        }

        if (geometryType === 'Point' || geometryType === 'MultiPoint') {
            return this.#mapSettings.renderPoints;
        }

        if (geometryType === 'LineString' || geometryType === 'MultiLineString') {
            return this.#mapSettings.renderLines;
        }

        return true;
    }

    /**
     * Filters GeoJSON features based on power parameters, bus types, and generation sources defined in MapSettings.
     * @param {Object} geojsonData Original GeoJSON FeatureCollection
     * @returns {Object} Filtered GeoJSON FeatureCollection
     */
    #filterGeojsonFeaturesByUserSettings(geojsonData) {
        if (!this.#mapSettings) return geojsonData;

        return {
            ...geojsonData,
            features: geojsonData.features.filter(feature => this.#shouldKeepFeatureByUserSettings(feature))
        };
    }

    /**
     * Determines whether a feature passes the property filters in MapSettings.
     * @param {Object} feature A GeoJSON feature.
     * @returns {boolean}
     */
    #shouldKeepFeatureByUserSettings(feature) {
        if (!this.#mapSettings) return true;

        const {
            vMax, vMin, pMax, pMin, qMax, qMin,
            minRange, maxRange,
            showGeneration, showTransmission, showDistribution,
            showCoal, showGas, showHydro, showWind, showSolar
        } = this.#mapSettings;

        const props = feature.properties;
        if (!props) return true;

        // Voltage Filter
        const v = props['V (kV)'];
        if (v !== undefined && (Number(v) < vMin || Number(v) > vMax)) return false;

        // Active Power Filter 
        const p = props['P (MW)'];
        if (p !== undefined && (Number(p) < pMin || Number(p) > pMax)) return false;

        // Reactive Power Filter
        const q = props['Q (Mvar)'];
        if (q !== undefined && (Number(q) < qMin || Number(q) > qMax)) return false;

        // Bus Range Filter
        const firstKey = Object.keys(props)[0];
        const busNum = firstKey !== undefined ? props[firstKey] : undefined;

        if (busNum !== undefined) {
            if (minRange !== undefined && Number(busNum) < minRange) return false;
            if (maxRange !== undefined && Number(busNum) > maxRange) return false;
        }

        // Bus Type Filter
        const typeStr = String(props['Type'] ?? '').toLowerCase();
        
        if (typeStr) {
            const isGen = typeStr.includes('generation');
            const isTrans = typeStr.includes('transmission');
            const isDist = typeStr.includes('distribution');

            if (isGen && !showGeneration) return false;
            if (isTrans && !showTransmission) return false;
            if (isDist && !showDistribution) return false;
        }

        // Generation Source Filter
        const sourceStr = String(props['Generation Source'] ?? '').toLowerCase();

        if (sourceStr) {
            const isCoal = sourceStr.includes('coal');
            const isGas = sourceStr.includes('gas');
            const isHydro = sourceStr.includes('water'); // The dataset uses 'water' instead of 'hydro'
            const isWind = sourceStr.includes('wind');
            const isSolar = sourceStr.includes('solar');

            if (isCoal && !showCoal) return false;
            if (isGas && !showGas) return false;
            if (isHydro && !showHydro) return false;
            if (isWind && !showWind) return false;
            if (isSolar && !showSolar) return false;
        }

        return true;
    }

    /**
     * Collects the identifiers of point features that pass the active property filters.
     * Feature IDs use the first property, matching the existing data-generation convention.
     * @param {Array} databaseLayers The current spatial layers from IndexedDB.
     * @returns {Set<string>}
     */
    #collectVisiblePointIds(databaseLayers) {
        const visiblePointIds = new Set();

        for (const layer of databaseLayers) {
            const features = layer.data?.features;
            if (!features) continue;

            for (const feature of features) {
                const geometryType = feature.geometry?.type;
                if (geometryType !== 'Point' && geometryType !== 'MultiPoint') continue;
                if (!this.#shouldKeepFeatureByUserSettings(feature)) continue;

                const firstKey = Object.keys(feature.properties ?? {})[0];
                const pointId = firstKey === undefined ? undefined : feature.properties[firstKey];
                if (pointId !== undefined && pointId !== null) {
                    visiblePointIds.add(String(pointId));
                }
            }
        }

        return visiblePointIds;
    }

    /**
     * Removes utility connections whose source or target point does not pass the active filters.
     * @param {Object} geojsonData Original GeoJSON FeatureCollection.
     * @param {Set<string>} visiblePointIds IDs of point features that pass the active filters.
     * @returns {Object} Filtered GeoJSON FeatureCollection.
     */
    #filterUtilityConnectionsByVisiblePoints(geojsonData, visiblePointIds) {
        return {
            ...geojsonData,
            features: geojsonData.features.filter(feature => {
                if (feature.properties?.Type !== 'UtilityConnection') return true;

                const sourceId = feature.properties.SourceUtilityNode;
                const targetId = feature.properties.TargetAssignedNode;

                return sourceId != null
                    && targetId != null
                    && visiblePointIds.has(String(sourceId))
                    && visiblePointIds.has(String(targetId));
            })
        };
    }

    /**
     * Handles the logic for a single layer, deciding whether to update its data, build it from scratch, or skip it.
     * @param {string|number} layerKey The unique ID of the layer.
     * @param {Object} layerGeojson The GeoJSON data for the layer.
     */
    #renderOrUpdateSingleLayer(layerKey, layerGeojson, visiblePointIds) {
        if (!layerGeojson || !layerGeojson.features || layerGeojson.features.length === 0) {
            return;
        }

        const geometryType = layerGeojson.features[0]?.geometry?.type;
        if (!geometryType) {
            return;
        }

        const sourceId = `source-${layerKey}`;
        const layerId = `layer-${layerKey}`;

        // 1. Settings Check: Should this geometry type be rendered globally?
        if (!this.#shouldRenderLayerByGeometryType(geometryType)) {
            // Actively remove the layer and source if they were already rendered but toggled off
            if (this.#webmap.getLayer(layerId)) {
                this.#webmap.removeLayer(layerId);
            }

            if (this.#webmap.getSource(sourceId)) {
                this.#webmap.removeSource(sourceId);
            }
            return;
        }

        // 2. Filter down the features array via MapSettings
        const filteredBySettings = this.#filterGeojsonFeaturesByUserSettings(layerGeojson);
        const filteredGeojson = this.#filterUtilityConnectionsByVisiblePoints(filteredBySettings, visiblePointIds);
        const existingSource = this.#webmap.getSource(sourceId);

        if (existingSource) {
            existingSource.setData(filteredGeojson);
            
            // Re-add the layer if it was removed by a previous settings change, but the source remained
            if (!this.#webmap.getLayer(layerId)) {
                // Pass the original layerGeojson to guarantee we can read the geometry type for configuration
                const layerConfig = this.#generateLayerConfig(layerId, sourceId, layerGeojson);
                
                if (layerConfig) {
                    this.#webmap.addLayer(layerConfig);
                }
            }
        } 
        else {
            this.#addNewLayerToMap(layerId, sourceId, filteredGeojson, layerGeojson);
        }
    }

    /**
     * Injects a brand new source and layer into the web map and attaches necessary events.
     * @param {string} layerId The constructed map layer ID.
     * @param {string} sourceId The constructed map source ID.
     * @param {Object} filteredGeojson The GeoJSON data (post-filters) to provide to the source.
     * @param {Object} originalGeojson The original GeoJSON used strictly to determine layer configuration properties.
     */
    #addNewLayerToMap(layerId, sourceId, filteredGeojson, originalGeojson) {
        this.#webmap.addSource(sourceId, {
            type: 'geojson',
            data: filteredGeojson
        });

        const layerConfig = this.#generateLayerConfig(layerId, sourceId, originalGeojson);

        if (layerConfig) {
            this.#webmap.addLayer(layerConfig);

            if (layerConfig.type === 'circle') {
                this.#attachPointEvents(layerId);
            }

            if (layerConfig.type === 'line') {
                this.#attachLineEvents(layerId);
            }
        }
    }

    /**
     * Generates a layer configuration object based on the GeoJSON geometry type.
     * @param {string} layerId The unique identifier to assign to the new layer.
     * @param {string} sourceId The identifier of the data source this layer will use.
     * @param {Object} geojsonData The GeoJSON FeatureCollection.
     * @returns {Object|null} The configuration object for `addLayer`, or `null` if the geometry type is unsupported.
     */
    #generateLayerConfig(layerId, sourceId, geojsonData) {
        // Inspect the first feature to determine the geometry type
        const geometryType = geojsonData.features[0]?.geometry?.type;

        if (!geometryType) {
            console.warn(`Skipping layer config for ${layerId}: First feature is missing a valid geometry type.`);
            return null;
        }

        const baseConfig = {
            id: layerId,
            source: sourceId,
        };

        // Render nodes/points (e.g., buses, substations)
        if (geometryType === 'Point' || geometryType === 'MultiPoint') {
            return {
                ...baseConfig,
                type: 'circle',
                paint: {
                    'circle-radius': 5,
                    'circle-color': [
                        'case',
                        ['==', ['get', 'Type'], 'Utility'], 'DarkOrchid', 
                        [
                            'match',
                            ['get', 'Generation Source'],
                            'Coal', GENERATION_COLORS.COAL,
                            'Black Coal', GENERATION_COLORS.COAL,
                            'Brown Coal', GENERATION_COLORS.COAL,

                            'Gas', GENERATION_COLORS.GAS,
                            'Natural Gas', GENERATION_COLORS.GAS,

                            'Hydro', GENERATION_COLORS.WATER,
                            'Water', GENERATION_COLORS.WATER,

                            'Wind', GENERATION_COLORS.WIND,
                            'Solar', GENERATION_COLORS.SOLAR,
                            GENERATION_COLORS.DEFAULT
                        ]
                    ],
                    'circle-stroke-width': 2,
                    'circle-stroke-color': '#000000'
                }
            };
        }

        // Render grid lines/edges (e.g., power lines, routes)
        if (geometryType === 'LineString' || geometryType === 'MultiLineString') {
            return {
                ...baseConfig,
                type: 'line',
                layout: {
                    'line-join': 'round',
                    'line-cap': 'round'
                },
                paint: {
                    'line-color': [
                        'case',
                        ['==', ['get', 'Type'], 'UtilityConnection'], 'DarkOrchid',
                        ['has', 'Voltage (kV) (L-L)'],
                        [
                            // If TRUE, evaluate the step expression
                            // Reminder: These are RANGES
                            'step',
                            ['get', 'Voltage (kV) (L-L)'],
                            VOLTAGE_COLORS.KV_66,
                            110, VOLTAGE_COLORS.KV_110_132,
                            220, VOLTAGE_COLORS.KV_220,
                            275, VOLTAGE_COLORS.KV_275,
                            330, VOLTAGE_COLORS.KV_330,
                            500, VOLTAGE_COLORS.KV_500
                        ],
                        // If FALSE, use the default color
                        // Some power lines in our dataset are missing the voltage property entirely.
                        VOLTAGE_COLORS.DEFAULT
                    ],
                    'line-width': [
                        'case',
                        ['has', 'Voltage (kV) (L-L)'],
                            [
                                'step',
                                ['get', 'Voltage (kV) (L-L)'],
                                3,      
                                110, 4,
                                220, 5,
                                275, 6,
                                330, 7,
                                500, 8
                            ],
                        3 // Fallback width
                    ],
                    'line-dasharray': [
                        'case',
                        ['==', ['get', 'Type'], 'UtilityConnection'],
                        ['literal', [2, 2]],
                        ['literal', [1, 0]]
                    ]
                }
            };
        }

        console.warn(`Unsupported geometry type: ${geometryType} for layer ${layerId}`);
        return null;
    }

    /**
     * Attaches mouse interaction events to points.
     * @private
     * @param {string} layerId The unique identifier of the map layer to attach events to.
     * @returns {void}
     */
    #attachPointEvents(layerId) {
        // Prevent event listener duplication
        if (this.#boundEventLayers.has(layerId)) {
            return;
        }

        this.#boundEventLayers.add(layerId);

        this.#webmap.on('mouseenter', layerId, () => {
            this.#webmap.getCanvas().style.cursor = 'pointer';
        });

        this.#webmap.on('mouseleave', layerId, () => {
            this.#webmap.getCanvas().style.cursor = '';
        });

        this.#webmap.on('click', layerId, (event) => {
            const feature = event.features[0];

            this.#selectPoint(feature, false);
        });
    }


    /**
     * Attaches mouse interaction events to lines.
     * @param {string} layerId The unique identifier of the map layer to attach events to.
     * @returns {void}
     */
    #attachLineEvents(layerId) {
        // Prevent event listener duplication
        if (this.#boundEventLayers.has(layerId)) {
            return;
        }

        this.#boundEventLayers.add(layerId);

        this.#webmap.on('mouseenter', layerId, () => {
            this.#webmap.getCanvas().style.cursor = 'pointer';
        });

        this.#webmap.on('mouseleave', layerId, () => {
            this.#webmap.getCanvas().style.cursor = '';
        });

        this.#webmap.on('click', layerId, (event) => {
            if (!event.features || event.features.length === 0) {
                return;
            }

            const properties = event.features[0].properties;

            // Format the properties into HTML for the popup
            const popupItems = Object.entries(properties)
                .map(([key, value]) => `<dt class="fw-bold">${key}</dt><dd>${value}</dd>`)
                .join('');

            const popupContent = /*html*/`
                <dl class="map__popup">
                    ${popupItems}
                </dl>
            `;

            new maplibregl.Popup({
                closeButton: true,
                closeOnClick: true,
                closeOnMove: true
            })
                .setLngLat(event.lngLat)
                .setHTML(popupContent)
                .addTo(this.#webmap);
        });
    }

    /**
     * Selects a point feature, draws a marker, and optionally flies to it.
     * @param {Object} feature The GeoJSON feature to select
     * @param {boolean} shouldFlyTo Whether the map should pan/zoom to the point
     */
    #selectPoint(feature, shouldFlyTo = true) {
        const coordinates = feature.geometry.coordinates;

        if (this.#activeMarker) {
            this.#activeMarker.remove();
        }

        this.#activeMarker = new maplibregl.Marker({
            color: '#009abd'
        })
        .setLngLat(coordinates)
        .addTo(this.#webmap);

        if (shouldFlyTo) {
            this.#webmap.flyTo({
                center: coordinates,
                zoom: 8, 
                essential: false, 
                speed: 1.2
            });
        }

        eventBus.emit(EVENTS.MAP_MARKER_CLICKED, feature.properties);
    }

    static {
        customElements.define('map-x', this);

        const styles = new CSSStyleSheet();
        
        styles.replaceSync(/*css*/`
            .map {
                z-index: var(--z-base);
                grid-column: 1/-1;
                height: 100vh;
                width: 100vw;

                & .maplibregl-popup-close-button {
                    color: var(--clr-black);
                }
            }
            .map__popup {
                color: var(--clr-black);
                max-height: 400px;
                overflow: scroll;
            }
        `);
        document.adoptedStyleSheets.push(styles);
    }
}