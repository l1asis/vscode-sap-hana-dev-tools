# Calculation views for the graph

Calculation views written for the tests of the calculation view graph (`docs/specs/diagnostics/calculation-view-graph.md`).

| File | Shows |
| :--- | :--- |
| `EVERY_NODE.hdbcalculationview` | Every node type and data source type, without a `<layout>` |
| `LINEAGE.hdbcalculationview` | Every section of the details panel: filters, a union with constants, a left outer join, a rank node, calculated, restricted and counted measures, a parameter and a variable. `PIER` is not mapped by one input of the union, and `OWNER` is in no node |
| `PLACED.hdbcalculationview` | Saved places of the nodes and the output, with a negative and a decimal number, and the shapes of a join editor |
| `PLACED_SOURCES.calculationview` | Saved places of the data sources too |
| `STAR.hdbcalculationview` | A star join with three shared dimensions: two over one view, one without a cardinality, renamed and hidden columns. The nodes and the output have saved places, a dimension has a shape of the star join editor alone |
