import { EnForm, ENGrid, EngridLogger } from "@4site/engrid-scripts";
// import { EnForm, ENGrid } from "../../../../engrid/packages/scripts"; // Uses ENGrid via Visual Studio Workspace

declare global {
  interface Window {
    EngagingNetworks: any;
  }
}

interface XVerifyConfig {
  statusField?: string;
  dateField?: string;
  dateFormat?: string;
  timeout?: number; // ms to wait for Xverify before letting the form through. Default: 5000
}

const XVERIFY_DEFAULT_TIMEOUT = 5000;
// Statuses Xverify returns for a real check. Anything else is treated as a service error.
const XVERIFY_KNOWN_STATUSES = ["valid", "invalid", "accept_all", "risky", "unknown"];
// Statuses that let the form submit. "unverified" is ours: Xverify was down, slow or returned an error.
const XVERIFY_PASS_STATUSES = ["accept_all", "unknown", "valid", "risky", "unverified"];
const XVERIFY_STATUS_LABELS: Record<string, string> = {
  valid: "Valid",
  invalid: "Invalid",
  accept_all: "Catch All (Potential to Bounce)",
  risky: "High Risk",
  unknown: "Unknown",
  unverified: "Unverified",
};

interface PendingRequest {
  id: number;
  email: string;
  force: boolean;
  timer: number;
}

// A later trim or lowercase of the field must not count as a different email.
function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

export class XVerify {
  public form: EnForm = EnForm.getInstance();
  public emailField: HTMLInputElement;
  public apiURL: string;
  public timeout: number;
  public emailWrapper = document.querySelector(
    ".en__field--emailAddress"
  ) as HTMLDivElement;
  public xvDate: HTMLInputElement | null = null;
  public xvDateFormat: string;
  public xvStatus: HTMLInputElement | null = null;
  private options: XVerifyConfig;
  private static instance: XVerify;
  private requestCount: number = 0;
  private pendingRequest: PendingRequest | null = null;
  // Email (normalized) that already had its one submit-time retry after an "unverified" result.
  private unverifiedRetriedEmail: string | null = null;
  private logger: EngridLogger = new EngridLogger(
    "XVerify",
    "blueviolet",
    "aliceblue",
    "🔍"
  );
  private submissionFailed: boolean = !!(
    ENGrid.checkNested(
      window.EngagingNetworks,
      "require",
      "_defined",
      "enjs",
      "checkSubmissionFailed"
    ) && window.EngagingNetworks.require._defined.enjs.checkSubmissionFailed()
  );
  constructor(options: XVerifyConfig) {
    this.emailField = <HTMLInputElement>(
      document.querySelector("#en__field_supporter_emailAddress")
    );
    this.options = options;
    this.xvStatus = this.options.statusField
      ? document.querySelector(`[name="${this.options.statusField}"]`)
      : null;
    this.xvDate = this.options.dateField
      ? document.querySelector(`[name="${this.options.dateField}"]`)
      : null;
    this.xvDateFormat = this.options.dateFormat
      ? this.options.dateFormat
      : "YYYY-MM-DD";
    this.timeout =
      typeof this.options.timeout === "number" && this.options.timeout > 0
        ? this.options.timeout
        : XVERIFY_DEFAULT_TIMEOUT;
    // The callback and email are added per request in validateEmail()
    this.apiURL =
      "https://www.xverify.com/services/emails/process/?type=json&autocorrect=0&apikey=nwf&domain=nwf.org";
    if (this.options.statusField && !this.xvStatus) {
      this.xvStatus = ENGrid.createHiddenInput(this.options.statusField);
    }
    if (this.options.dateField && !this.xvDate) {
      this.xvDate = ENGrid.createHiddenInput(this.options.dateField);
    }
    this.init();
    this.logger.log("LOADED", this.emailField);
  }
  public static getInstance(options: XVerifyConfig): XVerify {
    if (!XVerify.instance) {
      XVerify.instance = new XVerify(options);
    }
    return XVerify.instance;
  }
  private init() {
    if ([64320, 82994, 82995].indexOf(ENGrid.getPageID()) !== -1) {
      this.logger.log(`XVerify is Disabled for Page ID: ${ENGrid.getPageID()}`);
      return;
    }
    if (!this.emailField) {
      this.logger.log("E-mail Field Not Found", this.emailField);
      return;
    }
    if (this.emailField.value !== "" && !this.submissionFailed) {
      this.logger.log("X-Verify is Disabled for Autofilled Email Address");
      return;
    }
    this.form.onSubmit.subscribe(() => {
      if (this.form.submit) {
        this.logger.log("onSubmit: Validating Email");
        this.form.submit = this.validateSubmit();
        if (!this.form.submit) {
          ENGrid.enableSubmit();
          this.emailField.scrollIntoView({
            behavior: "smooth",
            block: "center",
          });
        }
      }
    });
    "change paste".split(" ").forEach((e) => {
      this.emailField.addEventListener(e, (event) => {
        if (!this.emailField.value) return;
        // Run after 100ms
        setTimeout(() => {
          this.validateEmail(this.emailField.value);
        }, 100);
      });
    });
    if (this.emailField.value) {
      this.validateEmail(this.emailField.value);
    }
    this.watchForRememberMe();
  }

  private deleteENFieldError() {
    const emailWrapper = <HTMLDivElement>this.emailField.closest(".en__field");
    emailWrapper.classList.remove("en__field--validationFailed");
    const errorField = <HTMLElement>(
      document.querySelector(".en__field--emailAddress>div.en__field__error")
    );
    if (errorField) errorField.remove();
  }

  private validateEmail(email: string, force: boolean = false) {
    const submit = document.querySelector(
      ".en__submit button"
    ) as HTMLButtonElement;
    // If the submit button is disabled by something else and force is false, return.
    // Our own pending request also disables it; that case goes on and is replaced below.
    if (submit && submit.disabled && !force && !this.pendingRequest) {
      this.logger.log("Submit Button Disabled");
      return true;
    }
    if (!this.emailField) {
      this.logger.log("E-mail Field Not Found. Returning true.");
      return true;
    }
    if (this.pendingRequest) {
      // Same email already being checked: keep that request, and remember if a submit asked for it.
      if (normalizeEmail(this.pendingRequest.email) === normalizeEmail(email)) {
        this.pendingRequest.force = this.pendingRequest.force || force;
        this.logger.log("Same email already being validated");
        return true;
      }
      // A different email replaces the request still waiting; the old answer is ignored.
      // Keep "force" if the replaced request was a submit.
      force = force || this.pendingRequest.force;
      this.clearPendingRequest();
    }
    ENGrid.disableSubmit("Validating Your Email");

    const id = ++this.requestCount;
    const callbackName = `xverifyCallback${id}`;
    const timer = window.setTimeout(() => {
      this.handleFailure(id, `No answer from Xverify after ${this.timeout}ms`);
    }, this.timeout);
    this.pendingRequest = { id, email, force, timer };

    // Each request gets its own JSONP callback, so a late answer can be told apart from the current one.
    // The callback stays defined until it runs, so a late answer does not throw.
    (<any>window)[callbackName] = (data: any) => {
      delete (<any>window)[callbackName];
      this.handleResponse(id, data);
    };
    const script = document.createElement("script");
    script.src = `${this.apiURL}&callback=${callbackName}&email=${encodeURIComponent(
      email
    )}`;
    // JSONP runs the callback before onload. If the request is still pending here, the callback never ran.
    script.onload = () => {
      this.handleFailure(id, "Xverify answered without calling back");
    };
    script.onerror = () => {
      this.handleFailure(id, "Could not reach Xverify");
    };
    document.head.appendChild(script);
  }

  private isPending(id: number) {
    return !!this.pendingRequest && this.pendingRequest.id === id;
  }

  private clearPendingRequest() {
    if (this.pendingRequest) {
      window.clearTimeout(this.pendingRequest.timer);
      this.pendingRequest = null;
    }
  }

  private handleResponse(id: number, data: any) {
    if (!this.isPending(id)) {
      this.logger.log("Ignoring late Xverify answer", data);
      return;
    }
    const request = this.pendingRequest as PendingRequest;
    this.clearPendingRequest();
    if (ENGrid.debug) console.log("Engrid XVerify handleResponse():", data);

    const status = data && data.email ? data.email.status : undefined;
    if (XVERIFY_KNOWN_STATUSES.indexOf(status) === -1) {
      this.logger.log(
        `Unexpected Xverify answer (status: ${status}). Letting the form through as Unverified.`,
        data
      );
      this.setStatus("unverified", request);
      this.valid();
    } else {
      this.setStatus(status, request);
      if (XVERIFY_PASS_STATUSES.indexOf(status) !== -1) {
        if (ENGrid.debug) console.log("Engrid XVerify:", "VALID");
        this.valid();
      } else {
        if (ENGrid.debug) console.log("Engrid XVerify:", "INVALID");
        this.emailField?.focus();
        this.invalid(data.email.message);
      }
    }
    this.finishRequest(request);
  }

  private handleFailure(id: number, reason: string) {
    if (!this.isPending(id)) return;
    const request = this.pendingRequest as PendingRequest;
    this.clearPendingRequest();
    this.logger.log(`${reason}. Letting the form through as Unverified.`);
    this.setStatus("unverified", request);
    this.valid();
    this.finishRequest(request);
  }

  private finishRequest(request: PendingRequest) {
    ENGrid.enableSubmit();
    if (request.force) {
      // Runs the submit flow again; validateSubmit() now finds a status.
      this.form.submitForm();
    }
  }

  private setStatus(status: string, request: PendingRequest) {
    const date = ENGrid.formatDate(new Date(), this.xvDateFormat);
    // A submit already waited on this check, so an "unverified" from it gets no second retry.
    if (status === "unverified" && request.force) {
      this.unverifiedRetriedEmail = normalizeEmail(request.email);
    }
    if (this.xvStatus) {
      this.xvStatus.value = XVERIFY_STATUS_LABELS[status] || status;
    }
    if (this.xvDate) {
      this.xvDate.value = date;
    }
    this.emailField.dataset.xverifyStatus = status;
    this.emailField.dataset.xverifyDate = date;
    // The status belongs to this email only; validateSubmit() checks it still matches the field.
    this.emailField.dataset.xverifyEmail = request.email;
  }

  // Kept for backwards compatibility (window.validateXverify). Answers are only used if a request is pending.
  public static validateXverify(data: any) {
    const xv = XVerify.instance;
    if (!xv) return false;
    if (!xv.pendingRequest) {
      xv.logger.log("validateXverify(): no pending request, ignoring", data);
      return false;
    }
    xv.handleResponse(xv.pendingRequest.id, data);
    return true;
  }

  public validateSubmit() {
    if (this.emailField && this.emailField.value !== "") {
      const email = normalizeEmail(this.emailField.value);
      const status = this.emailField.dataset.xverifyStatus;
      const checkedEmail = this.emailField.dataset.xverifyEmail;
      // No status yet, or the status belongs to an email the donor has since replaced.
      if (!status || checkedEmail === undefined || normalizeEmail(checkedEmail) !== email) {
        this.logger.log("XVerify Status Not Found for this email. Force Validating Email");
        this.validateEmail(this.emailField.value, true);
        return false;
      }
      // Xverify failed during an earlier check: try once more before letting the form through.
      if (status === "unverified" && this.unverifiedRetriedEmail !== email) {
        this.unverifiedRetriedEmail = email;
        this.logger.log("Email is Unverified. Retrying Xverify once before submitting");
        this.validateEmail(this.emailField.value, true);
        return false;
      }
    }
    if (
      XVERIFY_PASS_STATUSES.indexOf(this.emailField.dataset.xverifyStatus || "") !== -1
    ) {
      this.valid();
      return true;
    }
    this.invalid();
    return false;
  }
  public valid() {
    this.deleteENFieldError();
  }
  public invalid(message: string = "Invalid Email") {
    this.deleteENFieldError();
    const emailWrapper = <HTMLDivElement>this.emailField.closest(".en__field");
    emailWrapper.classList.add("en__field--validationFailed");
    const emailError = document.createElement("div");
    emailError.id = "engridEmailValidator";
    emailError.classList.add("en__field__error");
    emailError.innerHTML = message;
    emailWrapper.prepend(emailError);
  }

  /**
   * Watches for changes in the email field's parent element to detect when the "remember me" link is added.
   * If the "remember me" link is added, validates the email field and logs a message to the console if debug mode is enabled.
   */
  private watchForRememberMe() {
    const emailWrapper = <HTMLDivElement>this.emailField.parentElement;

    if (emailWrapper) {
      const mutationCallback: MutationCallback = (mutationsList, obs) => {
        for (let mutation of mutationsList) {
          if (mutation.type === "childList") {
            for (let addedNode of mutation.addedNodes) {
              if (
                addedNode instanceof HTMLElement &&
                addedNode.id === "clear-autofill-data"
              ) {
                window.setTimeout(() => {
                  this.validateEmail(this.emailField.value);
                  this.logger.log("REMEMBERME");
                }, 1500);
              }
            }
          }
        }
      };

      const observer = new MutationObserver(mutationCallback);
      const config: MutationObserverInit = { childList: true };
      observer.observe(emailWrapper, config);
    }
  }
}
