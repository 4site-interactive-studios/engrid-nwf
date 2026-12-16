/**
 * Opt-In Ladder permission group (PG) fields.
 *
 * Sets a hidden PG field to "Y" when the supporter opts in to a line of business
 * on the Opt-In Ladder page. The mapping is set in Engaging Networks: each opt-in
 * formblock gets one `optin-ladder-pg-<FIELD>` class per PG field it sets, where
 * <FIELD> is the field name without "supporter." (e.g. `optin-ladder-pg-NOT_TAGGED_9`
 * sets `supporter.NOT_TAGGED_9`). The PG fields are hidden fields on the same page,
 * with no default value.
 *
 * On submit:
 * - PG fields mapped to a checked opt-in are set to "Y"
 * - every other PG field is disabled, so EN gets no value for it and the
 *   supporter record keeps what it had
 *
 * Must be constructed BEFORE `new OptInLadder()`: OptInLadder removes the
 * formblocks of the other steps, so the full list of PG fields is read first.
 */
import { ENGrid, EnForm, EngridLogger } from "@4site/engrid-scripts";

const PG_CLASS_PREFIX = "optin-ladder-pg-";
const PG_CLASS_REGEX = /^optin-ladder-pg-([A-Za-z0-9_]+)$/;
const OPT_IN_CHECKBOX_SELECTOR =
  'input[type="checkbox"][name^="supporter.questions."]';

export class OptInLadderPermissionGroups {
  private logger: EngridLogger = new EngridLogger(
    "OptInLadderPG",
    "white",
    "darkgreen",
    "🏷"
  );
  private _form: EnForm = EnForm.getInstance();
  /** Every PG field mapped on the page, read before OptInLadder trims the steps. */
  private pgFieldNames: string[] = [];

  constructor() {
    if (ENGrid.getPageNumber() !== 1) return;
    const blocks = this.getMappedFormBlocks();
    if (blocks.length === 0) return;

    const names = new Set<string>();
    blocks.forEach((block) => {
      if (!block.querySelector(OPT_IN_CHECKBOX_SELECTOR)) {
        this.logger.error(
          "Formblock has a PG class but no opt-in checkbox",
          block
        );
      }
      this.getPgFieldNames(block).forEach((name) => names.add(name));
    });
    names.forEach((name) => {
      if (ENGrid.getField(name)) {
        this.pgFieldNames.push(name);
      } else {
        this.logger.error(`PG field ${name} is mapped but not on the page`);
      }
    });
    if (this.pgFieldNames.length === 0) return;

    this.logger.log(`PG fields on this page: ${this.pgFieldNames.join(", ")}`);
    this._form.onSubmit.subscribe(() => this.onSubmit());
  }

  private onSubmit() {
    // On the ladder only the current step is left; on the full page (not
    // embedded) every step is there, so check all of them.
    const optedIn = new Set<string>();
    this.getMappedFormBlocks().forEach((block) => {
      if (block.querySelector(`${OPT_IN_CHECKBOX_SELECTOR}:checked`)) {
        this.getPgFieldNames(block).forEach((name) => optedIn.add(name));
      }
    });

    const setToY: string[] = [];
    this.pgFieldNames.forEach((name) => {
      const field = ENGrid.getField(name) as HTMLInputElement | null;
      if (!field) return;
      if (optedIn.has(name)) {
        field.disabled = false;
        field.value = "Y";
        setToY.push(name);
      } else {
        // Runs again on every submit, so a cancelled submit doesn't leave a
        // field disabled for the next one.
        field.disabled = true;
      }
    });

    this.logger.log(
      setToY.length
        ? `Set to Y: ${setToY.join(", ")}`
        : "No PG field set on this submit"
    );
  }

  private getMappedFormBlocks(): HTMLElement[] {
    return Array.from(
      document.querySelectorAll<HTMLElement>(
        `.en__component--formblock[class*="${PG_CLASS_PREFIX}"]`
      )
    );
  }

  private getPgFieldNames(block: HTMLElement): string[] {
    const names: string[] = [];
    block.classList.forEach((className) => {
      const match = className.match(PG_CLASS_REGEX);
      if (match) names.push(`supporter.${match[1]}`);
    });
    return names;
  }
}
