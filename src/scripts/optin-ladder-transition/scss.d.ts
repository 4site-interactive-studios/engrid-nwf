// Lets TypeScript accept side-effect SCSS imports (webpack handles the file).
// Needed by editors running TypeScript 5.6+, which check side-effect imports.
// ENgrid migration: delete; ENgrid scripts don't import SCSS (styles live in packages/styles).
declare module "*.scss";
