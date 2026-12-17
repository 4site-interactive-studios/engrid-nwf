# Opt-In Ladder permission group (PG) fields

Sets a hidden permission group field to "Y" when a supporter opts in to a line of business on the Opt-In Ladder page (88894), so the teams that manage each opt-in can see new supporters.

## Setup in Engaging Networks

1. Add each PG field to the ladder page as a hidden field with no default value. Put them together in one formblock with the `hide` class, and leave `optin-ladder` off that formblock so the ladder doesn't remove it.
2. On each opt-in formblock (the one that has the `optin-ladder` class and the checkbox), add `optin-ladder-pg-` plus the field name without `supporter.`. For example, `optin-ladder-pg-NOT_TAGGED_9` sets `supporter.NOT_TAGGED_9`.

To see each field's code, add the `show-hidden-fields` class to the formblock with the PG fields and open the page preview (`?mode=DEMO`). The fields show as read-only text fields labelled "Hidden field: supporter.NOT_TAGGED_9". This only happens in preview mode, so the class can stay on the live page.

Several opt-ins can set the same PG field, and one opt-in can set more than one by adding one class per field.

## What happens on submit

- The opt-in is checked: its PG fields are set to "Y"
- The opt-in is not checked (the supporter declined): its PG fields are not sent, so the supporter record keeps what it had

PG fields that no checked opt-in maps to are disabled before EN reads the form, so a later step never sends a blank value.

## Testing

Add `?debug=true` and filter the console by `OptInLadderPG`. The log lists the PG fields found on the page and, on each submit, the fields set to "Y". A class that names a field missing from the page shows as an error.
