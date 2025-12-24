# TODO:

- [ ] frontend clear buttons
- [ ] performance plan
- [ ] integration tests
- [ ] explain AI tool usage

---

* startedAt and completedAt are poor names for the start and stop times of a cycle because SLAs are calculated with a NOW() fallback, matters are currently being given a "completedAt" attribute despite not being completed

* it looks like the EAV pattern has been used to facilitate a multi-tenanted system where Matter fields are dynamically added and removed. In this case the simple Zod input validation on field names would not suffice and would need to be replaced with a more complex validation logic. For now I have implemented a simple sortBy whitelist.

* date display timezones are not consistent between the frontend and backend

* decided not to thoroughly test the search functionality due to lack of test facilities for deterministic seed data

* "Sla" is a poor name for the SLA status attribute. It should be "slaStatus" or "sla_status".

---

# Decisions & Trade-offs

* I noticed the definition of a "Done" Matter was unclear in the assessment. The CycleTimeService was accepting a groupStatusName, but it seemed to me, this was a constant instead so I removed the parameter to simplify the logic.

* I decided to inject the repo into the CycleTimeService constructor rather than creating a new repo instance in the service. This allows for isolated tests and is better to avoid 

* I decided to use a CTE to represent a ubuiquitous sort value rather than doing complicated query logic in the ORDER BY clause. This is likely to be more performant and easier to maintain, but I'd need to run performance tests to confirm.

* I decided to implement the sort by of SLA Status by simply sorting by the cycle_time column. This seemed like a elegant simplification and avoided additional complexity.

* Because currency values are JSONB columns, I made the assumption that those JSONB shapes would be uniform, allowing me to orderBy their binary representation, again, to avoid additional complexity.

* I decided to use NULLS LAST on all sorted columns, this is ultimately a product decision, but allows for less complex logic in the CTE.

* I decided I was not going to improve the N+1 queries in the MatterRepo.getMatterFields method, which seems to me the most agregious performance issue. This did not seem to be part of the assessment.

---

# Recommendations & What I'd Do Next

* Refactor the SLA status search and CycleTimeService to use the same underlying query logic. SLA status should have a single source of truth and be calculated in the same way for all matters. If the team planned to implement Elasticsearch or some other search engine, I'd recommend using the Typescript as SSOT, but if SQL is remaining, then the DB query should determine the SLA status.

* I'd create Express middleware to abstract the Database connection and error handling and pass the client to the route handlers. This would avoid multiple connections for request, make testing much easier, and improve error handling.

* I would recommend the team start either using an ORM or building ORM-like abstractions. The MatterRepo has too many responsibilities and writing raw SQL is error prone and difficult to maintain.

* I would recommend the team use a more sophisticated logger and telemetry solution. I personally would not like to maintain a system with this level of query complexity without telemetry and observability.

---

# Performance Considerations & Scaling Plan

* I would use UUID v7 instead of v4 for the primary keys. This would drastically improve write performance. This avoids page fragmentation in the database.

* I would refactor the MatterRepo.getMatterFields method to use a single query to get all the fields for a matter. This would avoid the N+1 queries and improve performance.

* Depending on product requirements, there are a number of different approaches to handling search.
  I personally have implemented Elasticsearch (Opensearch) in a number of companies, but it is a heavy dependency and often requires a lot of configuration and maintenance.
  I would potentially investigate something like Typesense or ZincSearch instead. However Elasticsearch does allow arbitrary JS scripts to generate computed values (like SLA status), which would be a nice to have.

* Given a search service, the getMatters method could be implemented to use the search service entirely, with Postgres updating the index whenever a matter is updated.
  - This likely would mean decoupling the frontend from the fields shape, and instead allowing the frontend to operate on a simple document-like JSON matter.
