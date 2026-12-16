import { database } from "./Database.js";
import { OBJECT_STORES } from "./ObjectStores.js";
import { eventBus } from "./EventBus.js";
import { EVENTS } from "./Events.js";

let isLoadingDefaultData = false;

export async function loadDefaultData() {
    if (isLoadingDefaultData) {
        return;
    }

    isLoadingDefaultData = true;
    setDefaultDatasetStatus('loading', 'Checking for the default dataset...');

    try {
        const layers = await database.getAll(OBJECT_STORES.SPATIAL_LAYERS);
        const defaultLayers = [
            { fileName: 'lines_v2.geojson', url: './data/lines_v2.geojson' },
            { fileName: 'points_v3.geojson', url: './data/points_v3.geojson' }
        ];

        for (const defaultLayer of defaultLayers) {
            if (layers.some(layer => layer.fileName === defaultLayer.fileName)) {
                continue;
            }

            const response = await fetch(defaultLayer.url);

            if (!response.ok) {
                throw new Error(`Failed to fetch ${defaultLayer.fileName}: ${response.status} ${response.statusText}`);
            }

            const data = await response.json();

            if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
                throw new Error(`${defaultLayer.fileName} is not a valid GeoJSON FeatureCollection.`);
            }

            await database.put(OBJECT_STORES.SPATIAL_LAYERS, {
                fileName: defaultLayer.fileName,
                data,
                source: 'default'
            });
        }

        setDefaultDatasetStatus('ready', 'Default SNEM dataset loaded');
    }
    catch (error) {
        console.error("Failed to load the default dataset:", error);
        setDefaultDatasetStatus('error', "Couldn't load the default dataset.");
    }
    finally {
        isLoadingDefaultData = false;
    }
}

function setDefaultDatasetStatus(state, message) {
    eventBus.emit(EVENTS.DEFAULT_DATASET_STATUS_CHANGED, { state, message });
}
