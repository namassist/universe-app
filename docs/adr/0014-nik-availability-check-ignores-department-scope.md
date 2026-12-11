# NIK is unique across all companies, so its availability check ignores department scope

A NIK is unique across every company and department, but a department-scoped account reads employees only inside its own department: `GET /v1/employees/:nik` answers 404 for a NIK held elsewhere, while `POST /v1/employees` still refuses it with 409 `employee_exists`. The add-employee form checks the NIK when its field loses focus, so the admin learns about a duplicate before filling in the rest of the form. That check is therefore its own endpoint, `GET /v1/employees/nik-availability?nik=…` answering only `{ taken: boolean }`, and it deliberately ignores the caller's scope (owner, 2026-12-11). It is the one place where the API answers a question about an employee outside the caller's department.

- **Why accept the disclosure.** It reveals no more than the create already does: a scoped admin who posts a taken NIK learns it is taken from the 409. The check only moves that answer from the end of the form to the field.
- **What it does not reveal.** No name, department or link. The form's message is "NIK sudah terdaftar" with no way to open the record, because a scoped admin would get 404 there anyway.
- **Who may ask.** Only accounts that may create employees (`employees: manage`), the same people who could learn the answer from the create.
- **Not the final word.** The form never waits for the check before submitting; the create's 409 stays the authority, and the form shows it on the NIK field.

## Considered Options

- **Only the 409, shown on the NIK field.** No disclosure beyond today's, but the admin finds the duplicate after filling in about twenty fields.
- **Reuse the scoped `GET /v1/employees/:nik`.** No new endpoint, but for a scoped admin it reports a NIK held in another department as free, and the create then fails anyway.
