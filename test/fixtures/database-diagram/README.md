# Database diagram fixtures

Projects whose schema index `test/database-diagram.test.ts` draws as a database diagram.

- `hdi/` — an HDI project: foreign keys of a column, of the table and of `.hdbconstraint` files, an association of `WITH ASSOCIATIONS`, managed and unmanaged CDS associations and a composition, views that read tables, a synonym, a table function, a system view and a repository view, a table type, and a script with a copy of an artifact.
- `hdi/` also names objects that no file defines: a table of another container, the table of a constraint, the target of a synonym, a system view and a calculation view of `_SYS_BIC`.
- `xsc/` — an XS Classic project: key-value tables without foreign keys, a view whose query joins them, and an `.hdbdd` context with an association.
