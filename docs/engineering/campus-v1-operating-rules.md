# Campus V1 operating rules: RAIDER assessment and evidence

Supports the proposed amendment v0.2 in [the architecture reference](../campus-v1-architecture.md). Checked on 2026-12-26 against `main` at `be2879f` and the open stack #19 to #23.

In this file, **read** means found in a cited source, **tested** means executed, **proposed** means a design choice.

## RAIDER assessment

Reference: `RAIDER.md` in the project registry, upstream version of 2026-12-21. The copy in Trigenys Engineering OS (`docs/raider/RAIDER.md`) was imported earlier and lacks the "Platform-first" section, so the upstream text was used.

All 13 rules are kept. None is excluded. Eight were corrected with the same intent:

| Rule | Gap found in the first wording | Correction |
|---|---|---|
| R03 | An internal mission leading to no final result could complete without a person ever seeing it. | Internal only if a final mission depends on it; final is the default. |
| R04 | Making `digest` required would break the V1 wire contract, which the compatibility gate forbids. | Checked at submission; the schema is unchanged. |
| R05 | Always resuming could repeat an external effect (Idempotent). | Resume only if declared replayable, under a new fence. |
| R06, R07, R08 | Fixed numbers (Reusable, Agnostic). | Defaults in a workspace policy. Platform outages are not counted. |
| R11 | An entry test for everyone would have stopped agents already in service (Retroactive). | Dated transition status. |
| R13 | A separate copy mechanism would duplicate a shared service (Platform-first). | Existing outbox and shared storage. |

R01, R02, R09, R10 and R12 needed no correction of substance. R02 and R03 change ratified behaviour on purpose; RAIDER allows it when the change is versioned and documented, which is the purpose of the amendment.

Reuse decision: **Learn** from the systems cited below, **Build** the rules in the Mission Coordinator. They are domain rules on existing tables; no new service or dependency is proposed. For R08, the BIRDS research candidate was considered and not adopted: a simple cap meets the current need.

## Tested evidence

Disposable PostgreSQL 16 databases with synthetic data and simulated agents. No real engine, network or paid call.

1. The candidate SQL of #19, #20 and #21 was run unchanged on the 13 situations. R12 is already covered in SQL, and R01 in part: acceptance needs a review, but an unfavorable one is enough. The other situations are not handled yet, as expected at this stage of the stack. Two behaviours differ from the rules on purpose today: a review requesting changes waits for a person, and an expired lease always blocks.
2. The corrected rules were then added on top of that SQL as a separate schema, without editing it. 21 scenarios of 21 pass, on three consecutive runs. Removing one guard at a time, in 17 variants, makes at least one scenario fail each time.
3. The existing foundation, mission-storage and mission-lifecycle SQL tests still pass with the rules installed and no policy activated.

The restore epoch of the event cursor (R13) was tested only in an earlier model of the architecture text, not on this SQL.

Not tested: the high-risk exclusion of R03, the HTTP API, MCP, the worker, real agents, load, and the storage service. The prototype is not included here; each rule needs its own migration and tests in its work package. The 10 % target has no measurement yet.

## Acceptance tests to carry into the work packages

- R01/R02: request changes, then check that no human decision exists and that acceptance is refused.
- R03: three chained missions lead to one human decision; an internal mission without a final one waits for a person.
- R04: a reference without digest and an empty result are both refused.
- R05: a replayable mission is queued once; a non-replayable one is blocked; the late result is refused.
- R06: the mission stops after the limit, stays stopped when re-queued, and ignores an excused outage.
- R07 to R09: concurrent claims never exceed the limits, and waiting work proceeds after release.
- R10/R11: an unknown capability stops at once; an untested agent is refused; a transition agent is accepted until its date.
- R12 and autonomy: no step is skipped, a business question without a cited source does not reach a person, and a budget question reaches them directly.
- R13: restore an older backup, replay the copied decision twice, and find it applied once.
- Adoption: without a policy, existing tests give the same results.

## Integration notes

- #21 blocks every expired lease. Adding R05 is a new transition for declared missions, not a change to that default.
- #20 to #23 need no edit for this amendment. The rules can land as later migrations.
- The service owners, directors and Chief of Staff come from the organization chart proposed in #15 and #16.

## Lessons

- **Outage blamed on the agent.** A simulation counted a server outage as failed attempts. Prevention: excused attempts in R06.
- **Decision lost after a restore.** An older backup silently erased a decision. Prevention: R13.
- **Unreachable final decision.** Automatic completion of internal work can bypass the person if nothing depends on it. Prevention: the condition in R03 and its test.

## Sources read on 2026-12-26

- [Why Do Multi-Agent LLM Systems Fail?](https://arxiv.org/abs/2503.13657): step repetition, unawareness of termination, and missing or incorrect verification are observed failure modes; a verifier helps but is not enough. Supports R01, R06 and keeping final human acceptance.
- [LLM Evaluators Recognize and Favor Their Own Generations](https://arxiv.org/abs/2404.13076): evaluators can prefer their own output. Supports independent review; a reviewer on another engine is preferable when one is qualified.
- [Kubernetes Jobs](https://kubernetes.io/docs/concepts/workloads/controllers/job/): bounded retries, failures that can be ignored in the count, and a warning that the same program may start twice. Supports R05 and R06.
- [Graphile Worker error handling](https://worker.graphile.org/docs/error-handling): jobs of a crashed worker stay locked for hours by default. Supports explicit leases for R05 instead of relying on queue defaults.
- [GitHub protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches): approvals can be dismissed when the diff changes. Same principle as R04.
- [Paperclip organization chart](https://paperclip.ing/product/org-chart/), vendor description, not verified in use: blocked work goes up the reporting line, and agent-only review stops after three rounds by default. Comparable to R06 and to the autonomy ladder.
- [Levels of Autonomy for AI Agents](https://arxiv.org/abs/2506.12469), abstract: autonomy is a design decision separate from capability.
- [Cascaded Language Models for Cost-Effective Human-AI Decision-Making](https://arxiv.org/abs/2506.11887) and [Budgeted Act-or-Defer Multi-Agent LLM Deliberation](https://arxiv.org/abs/2606.29654): cheaper levels answer first and a person is consulted when uncertainty remains. Both use question-answer benchmarks, and neither supports a fixed 10 % rate. That figure is an operating target.
