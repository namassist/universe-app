# Create and edit forms share one behaviour, whatever holds them

Every form that creates or changes a record behaves the same way, so an admin who has learnt one form knows all of them (owner, 2026-12-11). The add/edit employee form (PR #107) is the pilot; the other screens adopt it as they migrate to server paging (ADR-0012), one screen group at a time, starting with the catalogues. The standard governs behaviour, not the container: a short form (a catalogue entry) stays in a dialog, a long one (an employee, a unit) gets its own page, and no existing dialog is moved to a page for the sake of the standard.

- **Required in a dialog and on a page.**
  - **Every refusal lands on its field.** Required and format errors are marked on their own fields when Save is pressed, the first wrong field in on-screen order is focused and scrolled into view, and there is no "check the form" toast. A field's error clears when that field changes.
  - **The API's refusals land on the field too.** A 422 `validation_failed` puts each `issues[].field` the form renders on that field, a 409 conflict on the field it names, and the rest of the form is kept. What belongs to no field is a toast: an issue on a field the form does not render, 403, 5xx, and a request that never reached the API.
  - **The save never gets stuck.** The button is disabled and says it is saving only while the request runs. A network failure is caught, shows the toast, re-enables the button and keeps everything typed.
  - **The form opens ready.** What the first paint needs (the record being edited, the choices its pickers offer) is prefetched or already cached: one wait, not two. The data arrives with the page, so there is no second fetch in the browser and no second wait for a dropdown, and the route skeleton covers that one wait. Pickers over a catalogue search locally from its selection list and show an inactive entry the record already holds as its label without offering it for new choices.
- **Required on a page only.**
  - **It returns to the list as it was.** The list passes its current URL as `returnTo`; after a save (and on Cancel, for an import) the page navigates with replace to that address, through one safe-return function that accepts only the list's own path with at most a query string and falls back to the bare path.
  - **Unsaved changes ask before a refresh.** While the form is dirty a `beforeunload` listener makes the browser confirm a refresh or a closed tab, and it is removed before the post-save navigation. In-app navigation is not intercepted.
- **Optional on a page.** "Save and add another", where records are entered in runs (the employee form has it; the catalogue dialogs do not, because catalogues are filled in bulk through import).
- **One home for the rules.** The validation-independent parts (mapping API errors to fields, first-invalid-field order, safe return, the dirty guard) live in one shared module with its tests, extracted from the employee form; a screen supplies only its fields and their order.

## Considered Options

- **Every create and edit on its own page.** One container everywhere, but a two-field catalogue entry would cost a navigation and a return for nothing. Rejected by the owner.
- **A shared form component.** Rejected: the forms differ too much in layout. What they share is behaviour, so the shared piece is a rules module and its hooks, not a component.

## Amendment

- 2026-12-11 (spec #124, owner): this record first said the form opens with no skeleton. Every admin page now sits under a loading boundary, so a skeleton covers the wait for the prefetched data; the decision itself (prefetch, no second wait inside the form) is unchanged.
- 2026-12-12 (rollout spec D, owner): a form that no longer fits a dialog without scrolling moves to its own page. The account form (several roles and the default among them) and the role form (the permission matrix) already make the admin scroll to see the whole record, and the integration client form will as scopes are added, each listing its endpoints. All three move to pages. Catalogue dialogs stay dialogs. "No existing dialog is moved to a page for the sake of the standard" still holds: these move because they outgrew the dialog, not to match the employee form.
- 2026-12-18 (spec #276, owner): a 422 `validation_failed` from the app's error handler now names its fields under `errors[].field`. A route that still builds its own refusal sends `issues[].field` until #247 moves it, and the forms read either. Which field a refusal lands on is unchanged.
- 2026-12-19 (spec #285, #290, owner): a business refusal is a 422 with its own word `code`, not a 409 (ADR-0016), as each API module moves to the rules; the roles routes are the first (`role_exists` on the name, `scope_unsatisfiable` on the scope). Such a refusal names its field under `errors[].field` and lands on that field as the 409 did. Routes not yet moved keep their 409 until #247 moves them, and the web's forms follow in #247's web phase.
