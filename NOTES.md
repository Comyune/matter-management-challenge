# NOTES

## AI Usage

All code was typed by me, except for some use of Cursor autocomplete used to finish tiny snippets like type definitions.

I used Clause Opus 4.5 in "Ask mode" to debug SQL queries and bugs, question my assumptions, and to analyse the results of EXPLAIN ANALYZE queries.

---

# Performance Considerations & Scaling Plan

* I ended up combining search terms into a computed _search_text column with a pg_trgm index. This is a simple and effective way to handle search, and is likely to be performant for most use cases. There is significant complexity added, meaning developers must maintain numerous PSQL functions and triggers... however this pain can be reduced by introducing better DB management tooling (migrations, DB function helpers, environment-aware tests etc)

* I would use UUID v7 instead of v4 for the primary keys. This would drastically improve write performance. This avoids page fragmentation in the database.

* I would refactor the MatterRepo.getMatterFields method to use a single query to get all the fields for a matter. This would avoid the N+1 queries and improve performance.

* Depending on product requirements, there are a number of different approaches to handling search.
  I personally have implemented Elasticsearch (Opensearch) in a number of companies, but it is a heavy dependency and often requires a lot of configuration and maintenance.
  I would potentially investigate something like Typesense or ZincSearch instead. However Elasticsearch does allow arbitrary JS scripts to generate computed values (like SLA status), which would be a nice to have.

* Given a search service, the getMatters method could be implemented to use the search service entirely, with Postgres updating the index whenever a matter is updated.
  - This likely would mean decoupling the frontend from the fields shape, and instead allowing the frontend to operate on a simple document-like JSON matter.

* This looks like a multi-tenant system, so I'd look at using partitioning tables by tenant ID, or perhaps even provisioning a separate database for each tenant, depending on your product requirements.

* It's hard to make recommendations on caching given my limited understanding of DB usage. My instinct is that the matters list sees a lot of churn with new items being added constantly. If users are sorting, filtering and changing this data often, then simply focussing on performant queries and elegant data models may trump caching full queries or requests.

---

## Left Incomplete Due to Time Constraints

- __Frontend clear button__ - Seemed pretty trivial, so left this out to work on more important things

- __In-depth testing__ - Due to the lack of deterministic seed data, I decided to focus on pragmatic testing rather than exhaustive. In a team, I would suggest rearchitecting the test suite, and postgres usage so seeds and transactions can be used ergonomically in testing.
I decided rearchitecting the test suite was outside the current scope.

- __Removal of N+1 queries__ - The retrieval of fields can be greatly improved but I felt this probably was outside the scope of the assessment (hard to tell with how it was worded).

- __Search for "In Progress" cycle times__ - Users can not currently search for matters that are "In Progress" because the cycle time is a computed value that changes moment-to-moment. This __could__ be achieved by computing at query time, but this seems so inefficient and low-value that I'm assuming it was not intended?

- __Additional EXPLAIN ANALYZE queries__ - I would have liked to have run additional EXPLAIN ANALYZE queries to understand the performance of the queries, but I did not have time to do so.

---

## Assumptions, Notes & Decisions

* I feel like the definition of the "Done" status is unclear, and what cycle time really meant to the user. In particular, it felt strange to perform searches on the cycle times of "In Progress" matters -- meaning the user would be searching against a computed value changing moment-to-moment.

* The startedAt and completedAt are poor names for the start and stop times of a cycle because SLAs are calculated with a NOW() fallback, matters are currently being given a "completedAt" attribute despite not being completed. I'm not sure if this is due to me misunderstanding the assessment, or if it is simply due to poor naming.

* It looks like the EAV pattern has been used to facilitate a multi-tenanted system where Matter fields are dynamically added and removed. In this case the simple Zod input validation on field names would not suffice and would need to be replaced with a more complex validation logic. For now I have implemented a simple sortBy whitelist.

* Date display timezones are not consistent between the frontend and backend

* Decided not to thoroughly test the search functionality due to lack of test facilities for deterministic seed data

---

# Decisions & Trade-offs

* I decided to use a sub-query to represent a ubuiquitous sort value rather than doing complicated query logic in the ORDER BY clause. This is likely to be more performant and easier to maintain, but I'd need to run performance tests to confirm.

* I decided to implement the sort by of SLA Status by simply sorting by the computed cycle_time column. This seemed like a elegant simplification and avoided additional complexity.

* Because currency values are JSONB columns, I made the assumption that those JSONB shapes would be uniform, allowing me to orderBy their binary representation, again, to avoid additional complexity.

* I decided to use NULLS LAST on all sorted columns, this is ultimately a product decision, but allows for less complex logic in the CTE.

* I decided I was not going to improve the N+1 queries in the MatterRepo.getMatterFields method, which seems to me the most agregious performance issue. This did not seem to be part of the assessment.

---

# Recommendations & What I'd Do Next

* I'd create Express middleware to abstract the Database connection and error handling and pass the client to the route handlers. This would avoid multiple connections for request, make testing much easier, and improve error handling.

* I would recommend the team start either using an ORM or building ORM-like abstractions. The MatterRepo has too many responsibilities and writing raw SQL is error prone and difficult to maintain.

* I would recommend the team use a more sophisticated logger and telemetry solution. I personally would not like to maintain a system with this level of query complexity without telemetry and observability.
