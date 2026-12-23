import { svc, typeChecked } from "@mslmio/eslint-config";

export default [
  { ignores: ["dist/**", "node_modules/**", ".aws-sam/**"] },
  ...svc,
  typeChecked(import.meta.dirname),
];
