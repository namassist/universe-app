import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";

import rule from "./no-colour-literal.mjs";

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const error = (colour) => ({ messageId: "literal", data: { colour } });

tester.run("no-colour-literal", rule, {
  valid: [
    // Tokens, and the one allowed literal: the cyan brand glow.
    `const a = <div className="bg-(--fill-subtle) text-(--text-primary)" />;`,
    `const a = <div className="shadow-[0_0_24px_rgba(0,212,255,.35)]" />;`,
    `const a = <div className="border-[rgba(0, 212, 255, 0.3)]" />;`,
    "const a = `shadow-[0_0_0_3px_rgba(0,212,255,.2)] ${x}`;",
    `const a = "var(--badge-danger-fill)";`,
    // Not colours: anchors, HTML entities, ids.
    `const a = "#main-content";`,
    `const a = "&#123;";`,
    `const a = "item #12";`,
    // A per-file allowance is the whole literal, spaces ignored.
    {
      code: `const a = "shadow-[0_0_0_3px_rgba(252,60,59,.18)]";`,
      options: [{ allow: ["rgba(252,60,59,.18)"] }],
    },
    {
      code: `const a = "border-[rgba(252, 60, 59, 0.18)]";`,
      options: [{ allow: ["rgba(252,60,59,0.18)"] }],
    },
  ],
  invalid: [
    {
      code: `const a = <div className="shadow-[0_0_0_3px_rgba(252,60,59,.18)]" />;`,
      errors: [error("rgba(252,60,59,.18)")],
    },
    {
      code: `const a = <div className="bg-[#fff] text-[#0054C7]" />;`,
      errors: [error("#fff"), error("#0054C7")],
    },
    {
      code: "const a = `border-[rgba(255, 255, 255, .08)] ${x}`;",
      errors: [error("rgba(255, 255, 255, .08)")],
    },
    {
      code: `const a = <rect fill="#ffffff" />;`,
      errors: [error("#ffffff")],
    },
    {
      code: `const a = { color: "hsl(10 20% 30%)" };`,
      errors: [error("hsl(10 20% 30%)")],
    },
    {
      code: `const a = "linear-gradient(rgba(1,19,46,.6), rgba(0,212,255,.2))";`,
      errors: [error("rgba(1,19,46,.6)")],
    },
    // The same hue at a new alpha is a new colour, not the allowed one.
    {
      code: `const a = "shadow-[0_0_0_3px_rgba(252,60,59,.5)]";`,
      options: [{ allow: ["rgba(252,60,59,.18)"] }],
      errors: [error("rgba(252,60,59,.5)")],
    },
    // A hue prefix is not an allowance.
    {
      code: `const a = "rgba(252,60,59,.18)";`,
      options: [{ allow: ["rgba(252,60,59"] }],
      errors: [error("rgba(252,60,59,.18)")],
    },
    // Other cyan-looking values are not the brand glow.
    {
      code: `const a = "rgba(0,212,254,.3)";`,
      errors: [error("rgba(0,212,254,.3)")],
    },
    // An allowance does not cover a different colour.
    {
      code: `const a = "bg-[rgba(1,2,3,.1)]";`,
      options: [{ allow: ["rgba(252,60,59"] }],
      errors: [error("rgba(1,2,3,.1)")],
    },
  ],
});
