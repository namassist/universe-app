/**
 * Refuses a colour literal in the web app (apps/web/AGENTS.md #3,
 * apps/web/docs/rules.md #5): every colour is a token from `globals.css`.
 * The one literal allowed is the cyan brand glow `rgba(0,212,255,...)`.
 *
 * It reads every string and template literal, so it also sees what sits
 * inside a Tailwind arbitrary value (`shadow-[0_0_0_3px_rgba(...)]`,
 * `bg-[#fff]`) or a gradient string, not only `className`.
 *
 * A file that cannot follow the rule today is listed in `eslint.config.mjs`
 * (`COLOUR_EXCEPTIONS`) with its reason and the literals it keeps, passed as
 * the `allow` option: each the whole colour with spaces removed, such as
 * `rgba(252,60,59,.18)`. Any other colour fails there, the same hue at
 * another alpha included.
 */

const RULE_FILE = "apps/web/eslint/no-colour-literal.mjs";

// `rgb()/rgba()/hsl()/hsla()/oklch()/oklab()/lab()/lch()/hwb()` and hex with 3,
// 4, 6 or 8 digits. A hex must not continue a word, a `&#` entity, a path or a
// `#12` counter, so anchors and ids are not read as colours.
const COLOUR =
  /(?<![a-z])(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\([^)]*\)|(?<![\w&#/-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi;

const BRAND_GLOW = /^rgba?\(0,212,255[,)/]/i;

const normalise = (colour) => colour.replace(/\s+/g, "").toLowerCase();

/** @type {import("eslint").Rule.RuleModule} */
export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Refuse a colour literal other than the cyan brand glow; use a token.",
    },
    schema: [
      {
        type: "object",
        properties: {
          allow: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      literal: `Colour literal {{colour}} is not allowed: use a token from globals.css (add one in both the dark and light blocks if none fits). Only the cyan rgba(0,212,255,...) glow is a literal. Rule: ${RULE_FILE}; see apps/web/docs/rules.md #5.`,
    },
  },
  create(context) {
    const allow = (context.options[0]?.allow ?? []).map(normalise);

    function check(node, text) {
      for (const match of text.matchAll(COLOUR)) {
        const colour = normalise(match[0]);
        if (BRAND_GLOW.test(colour)) continue;
        if (allow.includes(colour)) continue;
        context.report({
          node,
          messageId: "literal",
          data: { colour: match[0] },
        });
      }
    }

    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw);
      },
    };
  },
};
