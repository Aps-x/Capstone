import { VOLTAGE_COLORS } from "../../core/VoltageColors.js";
//------------------------------------------------------------------------------------
/**
 * Legend that explains the voltage lines. Dumb component.
 * @extends HTMLElement
 */
//------------------------------------------------------------------------------------
class VoltageLegend extends HTMLElement {

    connectedCallback() {
        this.classList.add('voltage-legend');
        this.#render();
    }

    #render() {
        this.innerHTML = /*html*/`
            <h3 class="voltage-legend__title">Line Voltage</h3>
            <ul class="voltage-legend__list">
                <li class="voltage-legend__item">
                    <span class="voltage-legend__color-line" style="background-color: ${VOLTAGE_COLORS.KV_500};"></span>
                    <span class="voltage-legend__label">500 kV</span>
                </li>
                <li class="voltage-legend__item">
                    <span class="voltage-legend__color-line" style="background-color: ${VOLTAGE_COLORS.KV_330};"></span>
                    <span class="voltage-legend__label">330 kV</span>
                </li>
                <li class="voltage-legend__item">
                    <span class="voltage-legend__color-line" style="background-color: ${VOLTAGE_COLORS.KV_275};"></span>
                    <span class="voltage-legend__label">275 kV</span>
                </li>
                <li class="voltage-legend__item">
                    <span class="voltage-legend__color-line" style="background-color: ${VOLTAGE_COLORS.KV_220};"></span>
                    <span class="voltage-legend__label">220 kV</span>
                </li>
                <li class="voltage-legend__item">
                    <span class="voltage-legend__color-line" style="background-color: ${VOLTAGE_COLORS.KV_110_132};"></span>
                    <span class="voltage-legend__label">110 kV / 132 kV</span>
                </li>
                <li class="voltage-legend__item">
                    <span class="voltage-legend__color-line" style="background-color: ${VOLTAGE_COLORS.KV_66};"></span>
                    <span class="voltage-legend__label">&le; 66 kV </span>
                </li>
                <li class="voltage-legend__item">
                    <span class="voltage-legend__color-line" style="background-color: gray"></span>
                    <span class="voltage-legend__label">No Data</span>
                </li>
            </ul>
        `;
    }

    static {
        customElements.define('voltage-legend', this);

        const styles = new CSSStyleSheet();
        
        styles.replaceSync(/*css*/`
            .voltage-legend {
                display: block;
            }
            .voltage-legend__title {
                font-size: var(--fs-050);
                font-weight: var(--fw-semi-bold);
            }
            .voltage-legend__list {
                margin-top: 16px;
                display: flex;
                flex-direction: column;
                gap: 12px;
            }
            .voltage-legend__item {
                display: flex;
                align-items: center;
                gap: 12px;
            }
            .voltage-legend__color-line {
                display: inline-block;
                width: 24px;
                height: 6px;    
            }
            .voltage-legend__label {
                color: light-dark(var(--clr-slate-800), var(--clr-slate-100));
            }
        `);
        document.adoptedStyleSheets.push(styles);
    }
}