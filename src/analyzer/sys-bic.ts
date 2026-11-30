/**
 * `[XSC]` -> `[HDI]` name of an object activated in the `_SYS_BIC` schema (`HANA-MIG-011`,
 * `docs/specs/diagnostics/migration-xsc-to-hdi.md` §3).
 *
 * The first `/` separates the package (whose levels use `.`) from the object name and becomes `::`.
 * Later `/` belong to the object name and stay: the views generated for a calculation view's hierarchies
 * are named `<view_name>/<column_name>/hier/<column_name>`.
 *
 * `sales.models/CV_ORDERS/REGION/hier/REGION` -> `sales.models::CV_ORDERS/REGION/hier/REGION`
 */
export function sysBicNameToHdi(name: string): string {
  return name.replace('/', '::');
}
