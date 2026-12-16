/**
 * Shows the hidden fields of any formblock with the `show-hidden-fields` class,
 * as read-only text fields labelled with the field name
 * (e.g. "Hidden field: supporter.NOT_TAGGED_9"), so editors can see each
 * field's code in the page preview.
 *
 * Only runs in preview/test mode (`?mode=DEMO`), so a class left on a live page
 * never shows the fields to supporters. With `?debug=true`, ENgrid's
 * DebugHiddenFields already shows every hidden field on the page.
 */
import { ENGrid, EngridLogger } from "@4site/engrid-scripts";

export const SHOW_HIDDEN_FIELDS_CLASS = "show-hidden-fields";

export class ShowHiddenFields {
  private logger: EngridLogger = new EngridLogger(
    "ShowHiddenFields",
    "black",
    "yellow",
    "👀"
  );

  constructor() {
    if (!ENGrid.demo) return;
    const fields = Array.from(
      document.querySelectorAll<HTMLInputElement>(
        `.en__component--formblock.${SHOW_HIDDEN_FIELDS_CLASS} input[type="hidden"][name]`
      )
    );
    if (fields.length === 0) return;

    fields.forEach((input) => {
      const label = document.createElement("label");
      label.className = "en__field__label";
      label.textContent = `Hidden field: ${input.name}`;

      const element = document.createElement("div");
      element.className = "en__field__element en__field__element--text";

      const wrapper = document.createElement("div");
      wrapper.className = "en__field en__field--text";
      wrapper.appendChild(label);
      wrapper.appendChild(element);

      input.parentNode?.insertBefore(wrapper, input);
      input.type = "text";
      input.readOnly = true;
      input.classList.add("en__field__input", "en__field__input--text");
      element.appendChild(input);
    });

    this.logger.log(
      `Showing hidden fields: ${fields.map((f) => f.name).join(", ")}`
    );
  }
}
