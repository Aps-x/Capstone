import "./lib/maplibre/maplibre-gl.js";
import "./ui/components/Map.js";
import "./ui/components/ControlPanel.js";
import "./ui/components/MarkerPanel.js";
import "./ui/components/Toaster.js";
import { database } from './core/Database.js';
import { DATABASE_SCHEMA } from "./core/DatabaseSchema.js";
import { loadDefaultData } from "./core/DefaultDataLoader.js";
//------------------------------------------------------------------------------------
/**
 * Application entry point.
 * @extends HTMLElement
 */
//------------------------------------------------------------------------------------
class App extends HTMLElement {
    constructor() {
        super();
    }

    async connectedCallback() {
        this.classList.add('app');
        this.setAttribute('role', 'main');

        try {
            await database.open(DATABASE_SCHEMA);
            this.#render();
            await loadDefaultData();
        }
        catch (error) {
            console.error("Application could not start because an error occured when opening IndexedDB", error);
        }
    }

    #render() {
        this.innerHTML = /*html*/`
            <control-panel></control-panel>
            <map-x></map-x>
            <marker-panel></marker-panel>
            <toaster-x></toaster-x>
        `;
    }

    static {
        customElements.define('app-x', this);

        const styles = new CSSStyleSheet();
        
        styles.replaceSync(/*css*/`
            .app {
                display: grid;
                grid-template-rows: 100vh;
                grid-template-columns: 400px 1fr 400px;
                grid-template-areas: "control-panel main marker-panel";
                max-height: 100vh;
                overflow: hidden;
            }
            @media (max-width: 768px) {
                .app {
                    max-height: unset;
                    grid-template-columns: 1fr;
                    grid-template-rows: 40dvh 30dvh auto;
                    grid-template-areas: "marker-panel" 
                                         "main" 
                                         "control-panel";
                }
            }
        `);
        document.adoptedStyleSheets.push(styles);
    }
}
