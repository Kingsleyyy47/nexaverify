# Supplier product descriptions

New imports start their customer description with the normalized supplier product name, followed by a blank line and the supplier's API description. Shopviaclone's descriptions for products 63 and 65 contain only account-format details; country/account characteristics are in the product name. Both are now included without inventing additional supplier information.

The import editor's **Use supplier description** button copies the latest loaded supplier name and description into the editable field. Changes are saved only with the normal import/save action. Imported custom text remains intact when opening the editor or receiving background catalogue updates. The combined description is limited to 4,000 characters and avoids an already duplicated heading. Text is rendered as text, never upstream HTML.

`20261222000100_supplier_descriptions.sql` enriches existing imported templates only when their description still exactly equals the raw supplier description (including an empty default). Customized descriptions and existing complete descriptions are preserved. No wallet functions, price settings, order snapshots, payment routes or PocketFi files change.

Regression coverage verifies default formatting, repeated headings, empty/long values, migration matching, custom descriptions, non-overwriting background sync and financial/order preservation with an actual synthetic purchase. HTTPS browser fixtures verify the populated import field, resetting to supplier text and saving the result. No paid provider operation is used.

Deploy the migration and code together after checking the prior deployed commit. Keep a private local backup of only descriptions selected by the migration. If reverting, restore a backed-up description only if the current text still equals the migration's enriched text; preserve subsequent administrator edits. Do not roll back financial records. Reverting the application removes the editor button/default formatting; combined descriptions already stored remain valid text.

API credentials remain in the existing server-only integration. This change introduces no browser calls to the supplier and no additional provider calls when clicking the description button.
