import { OptInLadderPermissionGroups } from "./scripts/optin-ladder-pg";
import { ShowHiddenFields } from "./scripts/show-hidden-fields";
import { OptInLadderTransition } from "./scripts/optin-ladder-transition";
import {
  Options,
  App,
  DonationFrequency,
  EnForm,
  OptInLadder,
} from "@4site/engrid-scripts"; // Uses ENGrid via NPM
// import {
//   Options,
//   App,
//   DonationFrequency,
//   EnForm,
//   OptInLadder,
// } from "../../engrid/packages/scripts"; // Uses ENGrid via Visual Studio Workspace
import "./sass/main.scss";
import { customScript } from "./scripts/main";
import { FormSwitch } from "./scripts/form-switch/form-switch";
import { XVerify } from "./scripts/xverify/xverify";
import Shop from "./scripts/shop/Shop";
import CwhApp from "./scripts/cwh/CwhApp";
// import { AnnualLimit } from "./scripts/annual-limit";
import * as Sentry from "@sentry/browser";

Sentry.init({
  dsn: "https://e40b25242c611ff23ac57c8fc28ed573@o4511371305615360.ingest.us.sentry.io/4511371359944704",
  sendDefaultPii: true,
  integrations: [Sentry.replayIntegration()],
  // Session Replay
  replaysSessionSampleRate: 0.1, // This sets the sample rate at 10%. You may want to change it to 100% while in development and then sample at a lower rate in production.
  replaysOnErrorSampleRate: 1.0, // If you're not already sampling the entire session, change the sample rate to 100% when sampling sessions where errors occur.
});

const options: Options = {
  applePay: false,
  CapitalizeFields: true,
  ClickToExpand: true,
  DecimalSeparator: ".",
  AutoYear: true,
  MediaAttribution: true,
  SkipToMainContentLink: true,
  SrcDefer: true,
  // ProgressBar: true,
  Debug: App.getUrlParameter("debug") == "true" ? true : false,
  RegionLongFormat: "supporter.NOT_TAGGED_132",
  TidyContact: {
    cid: "bef8ae72-076f-4188-9e29-45432964af49",
    us_zip_divider: "",
    record_field: "supporter.NOT_TAGGED_133",
    date_field: "supporter.NOT_TAGGED_134",
    status_field: "supporter.NOT_TAGGED_135",
    countries: ["us"],
    country_fallback: "us",
    phone_enable: true,
    phone_preferred_countries: ["us", "ca", "gb"],
    phone_record_field: "supporter.NOT_TAGGED_138",
    phone_date_field: "supporter.NOT_TAGGED_139",
    phone_status_field: "supporter.NOT_TAGGED_140",
  },
  OptInLadder: {
    iframeUrl:
      // TEST ONLY: points to the test copy for branch-assets validation. Revert to 88894 before merging.
      "https://support.nwf.org/page/105978/data/1?chain&engrid_hide[body-headerOutside]=class&engrid_hide[body-banner]=class&engrid_hide[content-footer]=class&engrid_hide[page-backgroundImage]=class",
    excludePageIDs: [
      "87303",
      "44240",
      "44219",
      "22541",
      "22540",
      "22538",
      "22539",
      "22463",
      "22462",
      "22461",
      "22460",
      "22325",
    ],
  },
  onLoad: () => {
    console.log("Starter Theme Loaded");
    const errorElement = document.querySelector(".en__error");
    if (errorElement) {
      Sentry.captureMessage(
        "Form submission failed: " + errorElement.textContent,
        {
          level: "error",
        }
      );
    }
    customScript(DonationFrequency, App);
    const xvOptions = (<any>window).XVerifyOptions;
    if (xvOptions) {
      (<any>window).XVerify = XVerify.getInstance(xvOptions);
    }
    (<any>window).validateXverify = XVerify.validateXverify;
    // new AnnualLimit();
    new ShowHiddenFields();
    // Must run BEFORE OptInLadder, which removes the other steps' formblocks
    new OptInLadderPermissionGroups();
    // TEMPORARY (theme-only): must run BEFORE OptInLadder, see src/scripts/optin-ladder-transition/MIGRATION.md
    new OptInLadderTransition();
    new OptInLadder();
    new Shop();
    new CwhApp();
  },
  onValidate: () => {
    Sentry.addBreadcrumb({
      message: "Form onValidate started",
    });
    const paymentType = App.getPaymentType();
    const phoneContainer = document.querySelector(
      ".en__field--phoneNumber"
    ) as HTMLElement;
    const form = EnForm.getInstance();
    form.validate = true;
    if (phoneContainer && paymentType === "ACH") {
      // Check if phone number is empty
      const phoneInput = phoneContainer.querySelector("input");
      if (phoneInput && !phoneInput.value) {
        App.setError(
          phoneContainer,
          "Phone Number is required for the Bank Account payment method"
        );
        form.validate = false;
      } else {
        App.removeError(phoneContainer);
      }
    }

    // Optional email field on specific pages
    if ([64320, 82994, 82995].includes(App.getPageID())) {
      if (App.getFieldValue("supporter.emailAddress") === "") {
        const email = `${App.getFieldValue(
          "supporter.firstName"
        )}${App.getFieldValue(
          "supporter.lastName"
        )}${Date.now()}-autofilled@noaddress.ea`;
        App.setFieldValue("supporter.emailAddress", email);
      }
    }
  },
  onResize: () => console.log("Starter Theme Window Resized"),
  onSubmit: () => {
    Sentry.addBreadcrumb({
      message: "Form onSubmit started",
    });
    const premiumGift = <HTMLInputElement>(
      document.querySelector('[name="en__pg"]:checked')
    );
    let excludePremiumGift: boolean | HTMLInputElement = false;
    if (premiumGift) {
      excludePremiumGift =
        premiumGift.value === "0"
          ? <HTMLInputElement>(
              document.querySelector(
                '[name="supporter.questions.100077"][value="Y"]'
              )
            )
          : <HTMLInputElement>(
              document.querySelector(
                '[name="supporter.questions.100077"][value="N"]'
              )
            );
      if (excludePremiumGift) {
        excludePremiumGift.checked = true;
        console.log("Excluding Premium Gift", excludePremiumGift);
      }
    }
    return true;
  },
};

if (document.body.dataset.engridTheme === "nwf2") {
  options.RememberMe = {
    checked: true,
    remoteUrl: "https://rememberme.nwf.org/index.html",
    fieldOptInSelectorTarget:
      "div.en__field--phoneNumber2, div.en__field--phoneNumber, div.en__field--email",
    fieldOptInSelectorTargetLocation: "after",
    fieldClearSelectorTarget: "div.en__field--email div",
    fieldClearSelectorTargetLocation: "after",
    fieldNames: [
      "supporter.firstName",
      "supporter.lastName",
      "supporter.address1",
      "supporter.address2",
      "supporter.city",
      "supporter.country",
      "supporter.region",
      "supporter.postcode",
      "supporter.emailAddress",
    ],
  };
}

// TEMPORARY (theme-only): must run before new App(), see src/scripts/optin-ladder-transition/MIGRATION.md
OptInLadderTransition.installEngridMessageGuard();
new App(options);

(<any>window).FormSwitch = FormSwitch;
