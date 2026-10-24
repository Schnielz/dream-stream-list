# Independent offline-sync architecture review

**Baseline:** `docs/SPECIFICATION.md` v1.2, 23 October 2026.  
**Scope:** Architecture/design only. No application implementation, deployment, repository push or external-service write.  
**Evidence:** Specification inspection and primary documentation review; no application, device, capacity or infrastructure tests were performed. Algorithms below are proposed design decisions, not claims of an existing implementation.

## 1. Decision

**The specified rules are feasible with a small SQL-backed modular monolith. No user-level feature compromise, CRDT, event-sourced domain model or distributed transaction system is presently necessary.**

Recommend:

- One authoritative backend instance with an explicit FIFO mutation-admission queue and short SQL transactions. SQLite on persistent local storage is a suitable initial candidate, subject to the actual host/storage check; PostgreSQL would not change the protocol.
- Separate commands for complete text/status state, existence and manual ordering. Do not upload an undifferentiated client stream snapshot.
- IndexedDB containing the last authoritative server base, durable pending intents, an immutable in-flight envelope and durable held-delete/Undo records.
- Permanent minimal identity/tombstone rows and permanent compact deduplication watermarks per writer origin. Neither is an age-pruned synchronization log.
- **No historical change log initially.** Current-state rows with `changedRevision`, permanent tombstones and a consistent read cursor suffice for incremental state synchronization. Supply a full live snapshot when necessary.
- Immediate upload when eligible; short-interval foreground polling for changes. Add server push only if measurement justifies it.

SQLite documents serialized writes and snapshot isolation; these support this design, but database write serialization alone does not establish HTTP arrival order.[1] IndexedDB provides atomic transaction completion and a strict durability hint; the latter is not a universal guarantee against browser-storage deletion or arbitrary device failure.[2]

## 2. Invariants to implement and assert

1. **Identity:** Item identity, stream, kind and original `createdAt` never change. Client creation time is display data, not a conflict clock (DATE-01/04).
2. **Authorization:** Every read and command is scoped to an authorized account/stream; an item ID never confers permission. Future stream access belongs behind a replaceable authorization boundary, not a permanent `item.owner === currentUser` assumption.
3. **Edit register:** A list-item edit carries and replaces `(text, checked)` together. A heading carries only text. There are no server-side checkbox toggle commands or field merges (CON-01).
4. **Existence register:** Ordinary edits and order IDs cannot make a tombstone live. Only initial creation of an unseen identity or explicit Undo restoration can establish existence (CON-02/05).
5. **Order:** The order contains every live item exactly once and no tombstones. Only explicit manual-order commands replace known-item order. Create appends; delete removes; restoration inserts only its affected identities (SYNC-02/03).
6. **Exactly-once effect:** A retry of a previously accepted envelope has no new edit, existence or order effect, even when a newer command from another device has intervened (DER-03).
7. **Local durability:** An action is not presented as locally saved until its transaction containing its intent/payload commits. Network transmission is never the mechanism that makes an action durable.
8. **No expiry:** Pending intents, writer deduplication state and server deleted-identity information are not discarded for age. Session expiry does not expire offline work (OFF-04/AUTH-04).
9. **Honest confirmation:** Local durability, waiting for upload, authentication required, failure and confirmed server storage are distinct states (DER-04).
10. **Atomic base replacement:** A pull/full snapshot replaces only the server base. It never clears pending user intent or restarts an old Undo window.

An ordinary stale edit arriving *after an explicit restoration* can update the now-live item under CON-01; it did not cause the resurrection. Do not invent an additional per-lifetime edit rejection rule without a specification change.

## 3. Minimal logical records

These are protocol/schema responsibilities, not a mandated ORM or application implementation.

| Record | Essential fields and retention |
|---|---|
| Account/session | Immutable account ID; password/session machinery and account authentication generation for reset. Session expiry is independent of writer history. |
| Stream | Stream ID; current monotonically increasing server revision; current ordered live ID array; order revision. A single transactional JSON order array is adequate as a starting proposal. |
| Item identity/state | Stream + item ID; immutable kind/createdAt; live/deleted flag; nullable live text/status; last changed revision. Keep deleted identities indefinitely; deleted text need not remain server-side. |
| Writer watermark | Stream + random writer-origin ID; highest accepted envelope number; latest envelope digest; latest receipt/result and its committed revision. Permanent, not tied to a 90-day login session. |
| Local account partition | Account ID, active local generation, writer origin, next-envelope information, server epoch/cursor, authoritative base and pending intent records. |
| Local held deletion | Owner document incarnation, batch ID/state, captured complete item payloads, restoration reference order, ordered batch IDs and current deadline. Written at deletion time, not on window expiry. |

Use integers/cursor serialization that cannot lose precision in JavaScript. UUID-style random IDs are generated before offline creation; never derive identity from text or timestamps. Items and writer origins must not reuse an ID after local storage reset.

A tombstone can remove text/status while retaining identity, stream, kind and original creation time. The restoring client supplies the captured content. A full resync need only transfer live rows plus order; it need not download the entire permanent tombstone registry to a new device.

## 4. Server ordering and transaction boundary

### 4.1 What “server arrival” means

Define the linearization order as admission of a complete, bounded, authenticated command envelope to the single mutation queue. Preserve that FIFO order through execution; commands within an envelope run in their listed order. Do not sort by client time, request-start time, UUID or background worker completion time.

Concurrent arrivals have a server-assigned total order; the product does not require determining which network packet first reached a socket. Document this definition. A request that never committed is not confirmed; after a server crash its retry obtains a new effective arrival position. A committed request keeps its original effect through deduplication.

Check session validity/account authentication generation again inside the mutation transaction, so a password reset ordered before the mutation cannot be bypassed by an earlier asynchronous authentication check. A deployment with multiple independent backend writers would invalidate the simple in-memory FIFO assumption and requires a shared admission order or an equivalent database serialization design before scaling out.

### 4.2 Commit one immutable envelope

One browser-origin/stream writer sends at most one outstanding immutable envelope:

`{streamId, serverEpoch, writerOrigin, envelopeNumber, protocolVersion, commands[]}`

Reject an epoch mismatch before applying commands or advancing a watermark. Every in-flight client request also carries a local sync-generation token for response fencing; this is separate from its immutable mutation payload.

For watermark `h`:

- `n == h + 1`: validate and atomically apply ordered commands, advance stream revision, persist watermark/digest/receipt and commit. Send success only after commit.
- `n == h`: return the stored receipt without reapplying; reject a different digest.
- `n < h`: return “already processed” without reapplying. The normal one-outstanding-envelope client should not need a historical outcome for this case; recover with authoritative state if it occurs.
- `n > h + 1`: reject as a protocol gap; do not silently skip commands.

A new envelope advances the stream revision even when some domain commands are intentional no-ops, allowing its receipt to name a committed revision. Mutation state, stream revision and deduplication metadata must share the same transaction. `BEGIN IMMEDIATE` is the natural SQLite transaction candidate; the documented isolation behavior makes intermediate state invisible to other connections.[1]

An envelope can batch ready offline work to avoid a round trip per checkbox. Do not coalesce or reorder commands across create/manual-order/Undo barriers. Transport batches have byte/command bounds, but must support the specified complete 10,000-ID manual-order command; choose actual limits from serialization/host measurements rather than imposing a smaller product limit.

Malformed envelopes roll back without advancing the watermark. Expected semantic no-ops, such as editing a tombstone, produce terminal results and do advance it. Genuine protocol/collision errors retain the local payload with a visible error; never silently drop them to unblock a queue.

### 4.3 Why a watermark rather than permanent per-edit receipts

A time-limited operation-ID cache is incorrect for indefinitely offline retries. An unlimited receipt row for every edit is correct but unnecessarily grows with every checkbox action. A permanent per-writer high-watermark is sufficient **only because** envelope numbers are contiguous, payloads become immutable before transmission, no next envelope is sent before the previous is settled, and all tabs share this discipline.

If that discipline becomes inconvenient, use permanent per-operation receipts instead. Do not retain a finite TTL cache and claim equivalent semantics. Deduplication state is not an event-sourced domain history.

## 5. Command semantics

### CREATE

Carry immutable identity/kind/createdAt and initial complete text/status. An unseen ID becomes live and is appended to current order. For a batch, creates retain their listed device-local relative order.

A known ID is never recreated by CREATE: if immutable metadata match, return an existing-identity no-op, whether live or deleted; conflicting immutable metadata are an error. In particular, CREATE is not an upsert that overwrites current content or revives a tombstone.

### PUT_CONTENT

Carry item ID and the entire captured text/status pair (text only for headings). Replace the pair only if currently live. For deleted items return a deletion-won no-op; never insert a missing row. Do not read current server text and merge it with a checkbox intent. Replaying the frozen payload is exactly the chosen potentially destructive CON-01 behavior.

### DELETE_BATCH

For each known identity, mark deleted, clear live content if desired and remove it from order. Applying a genuinely new delete to an already deleted identity is still an existence action; its envelope is recorded. Unknown IDs indicate a broken dependency/protocol rather than permission to fabricate an item.

### SET_MANUAL_ORDER

Carry the exact distinct ID snapshot captured at the user's completed drag, not a refreshed order generated during synchronization.

With current live order `C` and submitted list `S`:

- `K = S` filtered to IDs currently live in this authorized stream.
- New order is `K` followed by members of `C` absent from `K`, in their current relative order.

Validate uniqueness and scope; unknown/nonlive IDs do not create rows. Never infer a delete from absence. Only drag creates this command. An item's later manual-order command must remain after its earlier CREATE in the outbox/envelope. An ordinary create response cannot subsequently “append it again.”

### RESTORE_BATCH (explicit Undo only)

Carry the captured full payload for every batch item, ordered batch IDs, and a conditional placement proposal. Validate immutable metadata against retained identities; restore uses the **same** IDs and original times. Locally created IDs must have their CREATE delivered first; RESTORE is not arbitrary creation of unseen server identities.

Apply the captured text/status for the explicitly restored items and make them live in one transaction. Restoration is an existence action even if an affected item is currently live on the server. Its payload must survive loss of server deleted text and loss of the local UI window after Undo was already tapped.

Do not offer the protocol command as a general user-facing recycle bin. An authorized client could fabricate commands, as it could fabricate edits; server authorization and immutable identity checks are the security boundary, not trust in a client-side five-second clock.

## 6. Undo placement without a list CRDT

Keep a durable local restoration reference order with ghost slots for items hidden by the current Undo batch. With no intervening order/membership conflict this represents the original positions of all deleted items, including noncontiguous selections and headings. Further deletions merge into the batch; the deadline restarts. New IDs appearing during the window can be added to the local reference; complex position changes may conservatively select the conflict path.

RESTORE placement is conditional on the *current* order, not an unconditional old snapshot:

1. Remove all batch IDs from current server order to obtain the current survivor order.
2. Validate that every batch ID occurs exactly once in the restoration reference. Filter that reference order to surviving live items plus restored batch items. Derive its nonbatch survivor sequence.
3. If that survivor sequence equals the complete current survivor order, and the batch order is consistent, use the reference with restored IDs reinserted at their captured slots.
4. Otherwise remove batch IDs from current order and append the entire restored batch as one block in its recorded relative order.

The fallback moves only the restored batch: unrelated items retain their current relative order, foreign additions are not lost and foreign manual order is not reset. Include already-live batch IDs in this relocation, otherwise partially foreign-deleted batches could violate the required relative batch order. The exact path restores sparse original positions; the conflict path uses DEL-04/AC-37's expressly allowed simpler placement.

This conditional survivor comparison avoids stale numeric-index reinsertion and does not need a permanent neighbor-history log. A conservative fallback is preferable to inventing complex reconstruction.

## 7. Durable local pipeline and rebasing

### 7.1 Keep authoritative base separate from optimistic intent

Store the last pulled server base/cursor separately from pending complete commands and held-delete overlays. Render a projection obtained by replaying pending intent over that base:

- PUT_CONTENT changes only a live projected item.
- An order ID never revives a deleted item.
- A held delete hides its items without sending a server mutation.
- Pending CREATE and explicit RESTORE can establish projected existence.

Remote pulls must not destroy captured Undo payloads or turn a pending edit into a new payload using a remote checkbox value. Do not rebuild a SET_MANUAL_ORDER from a refreshed server list: IDs unknown at drag time must remain unknown to that command.

### 7.2 Assign wire numbers at dispatch, not at UI gesture time

A durable UI-intent ordinal and a wire envelope number are different things. Held deletes have no wire number and are not embedded in an outgoing request while the window is active.

The dispatcher selects ready intents in their dependency-preserving local order, bypassing held deletions, and persists the exact next envelope before sending. Unrelated changes must not wait behind a five-second held delete, because their own SYNC-01 clock has already started. Dependent CREATE must precede later edits/order/restore; batching can preserve these barriers directly.

Before the first local render claims “saved,” commit the intent and enough state to reconstruct its projection in one IndexedDB transaction. Wait for transaction completion, not just individual request success.[2] Request strict durability for irreplaceable user-intent transactions, while acknowledging that this is a browser durability hint.[2]

### 7.3 Settle ACK and authoritative state together

A receipt confirms processing, not that the client has the newest stream state. Pull through at least the receipt's committed revision, then atomically install the new base/cursor and remove exactly the acknowledged envelope's included intents. Any newer local intents remain and are reprojected. A full snapshot follows the same rule.

It is safe to retain a received receipt durably while waiting for its pull; it is not safe to discard the only replayable state and leave an older base displayed. Serializing this settle step with dispatch keeps the one-outstanding-envelope rule simple. Later commands can be collected into the next bounded batch in the meantime.

### 7.4 Multiple tabs and overlapping requests

Use one persisted writer origin per account/stream/browser-storage partition. Allocate intents and the sole immutable outgoing envelope in overlapping IndexedDB read/write transactions. IndexedDB specifies serialization for such overlapping write scopes.[2]

No durable leader election is needed: tabs may read and transmit the same outstanding envelope, but only an IndexedDB compare-and-set transaction may allocate or settle it. Do not hold a cross-tab lock across a network request, which could leave a foreground tab waiting on a frozen owner. A paused old tab may still complete a request; duplicate transmissions are safe because they carry the same persisted envelope and the server deduplicates it. A BroadcastChannel wake-up is only a latency optimization.

When settling responses, compare envelope identity and the current local account generation. A stale callback must not remove a newer envelope. In the same server epoch never install a pull with `H < storedCursor`; merge base/cursor/settlement in a serialized transaction. A response from an older epoch cannot overwrite a newer-epoch recovery. These checks prevent out-of-order tab responses from regressing the authoritative cache.

Each Undo batch is owned by a document incarnation, not a dispatcher. While its Undo window is active, the owner holds a named Web Lock; the API provides same-origin window/worker coordination.[4] Another tab may finalize an orphan after acquiring its absent owner's lock. Acquire the owner lock before publishing the held record; release it when that batch becomes UNDONE/RELEASED or its document exits. A newly opened tab must not expire another still-visible tab's Undo just because that batch was not created in the new tab. Deadline expiry can finalize any still-held batch, regardless of lock ownership. An owner rechecks durable batch state before accepting Undo.

The initiating document becoming hidden ends its batch; another unrelated tab becoming hidden does not end it. All state transitions are compare-and-set IndexedDB transactions, so Undo and timeout cannot both win locally. Revalidate current account generation on focus/resume before allowing a stale tab to render/use account data.

## 8. Held delete and Undo lifecycle

State machine:

`HELD -> UNDONE` or `HELD -> RELEASED -> included in immutable envelope -> confirmed`

- At deletion, atomically save captured payloads/reference, owner and HELD state, then hide locally. Do not rely on a future timer to save the delete intent.
- A further deletion into that active document's batch merges payloads and restarts the shared five-second deadline. No part of the held batch is transmitted early.
- Undo atomically wins only from HELD: cancel the staged delete, record a durable explicit RESTORE intent and restore the local projection. **Always record RESTORE, even though the local delete was never sent.** A foreign deletion may already exist or may arrive after the Undo tap but before synchronization. “Just remove my delete” fails CON-05.
- On expiry or owner hidden transition, atomically RELEASE and attempt immediate dispatch. Network keepalive can be a best-effort optimization, not the durable copy or an acknowledgement substitute.
- On reopening after owner termination, RELEASE any orphaned held batch and never restart its old UI window. Its deletion was durable from the original gesture even if the visibility handler never executed.
- Once RELEASED, that batch has no local Undo. Do not mutate or cancel an already transmitted immutable delete envelope. A later new user action gets a new command.

Chrome's lifecycle guidance specifically warns that discard/termination can occur without usable final callbacks, and treats the hidden transition as the last reliably observable opportunity on mobile.[3] Therefore DEL-07 is achievable as a best-effort flush plus durable replay, not a guaranteed final network send.

## 9. Pull protocol: current-state deltas, not an event history

For cursor `r`, start one consistent read transaction, read current stream revision `H`, then read authorized item rows with `changedRevision > r` and the current order if its revision exceeds `r`. Return final live values or tombstones and cursor `H` from that same snapshot. Index `(streamId, changedRevision)`.

Because synchronization needs final state rather than intermediate events, several writes to one row can collapse to its current value. A delete then explicit restore yields the live final state; a restore then delete yields a tombstone. Permanent rows ensure an old client can still discover a deletion. The SQL snapshot must cover revision, rows and order together, rather than issuing unrelated “latest” queries.[1]

For an initial client, invalid cursor, changed database epoch or protocol migration, return a consistent full live snapshot/order instead. Keep pending intents while replacing the base. Never accept `clientCursor` as evidence that a write was processed; only writer-watermark state proves that.

A bounded change log is an optional optimization, not a correctness requirement. If introduced later, it needs an explicit retained-cursor floor: below the floor, return snapshot-required. Its pruning must not remove permanent identities or writer watermarks. No client needs indefinite historical deltas, but indefinitely old outboxes need indefinite replay safety.

Avoid advancing a cursor midway through a paginated mutable scan. Initially use one bounded response sized for the agreed stream; if tombstone growth makes old deltas large, switch that request to a consistent live snapshot. Snapshot paging, if later necessary, requires a stable snapshot token/version, not independent reads with an advancing final cursor.

## 10. Authentication, logout and recovery boundaries

### Session expiry and password reset

A 401/authentication-generation failure pauses network writes and asks for reauthentication; it does not clear the base, writer identity, envelope, pending intents or offline capabilities. Reset invalidates sessions, not deduplication history. Reauthentication must match the same immutable account ID before attaching existing queued work; a similarly spelled username is not sufficient.

### Confirmed logout

Freeze new local writes/dispatch while obtaining the user's confirmation. Canceling restores operation without deleting anything. Confirming atomically marks the local account generation inactive and removes account base, intents, held Undo payloads and credentials, then clears in-memory views/search indexes and signals other tabs. Cache only the application shell, not authenticated API responses in a shared service-worker cache.

Every callback/IDB write must check the account generation so a late response cannot repopulate a logged-out account. Retired origins remain on the server for deduplication; a later fresh login after local data deletion gets a fresh origin. Local logout must work offline, and no discarded, never-dispatched intent is later resent.

**Unavoidable boundary:** Local abort cannot retract an already delivered/committed server request. When online, an ordered origin/session retirement barrier can fence later requests; it still cannot undo an earlier commit. AUTH-06/AC-21 do not require rollback of already sent mutations. If the intended meaning expands to “offline logout must guarantee that even an already transmitted, uncertain request can never commit later,” that needs a user decision: require online-confirmed logout/fencing or accept this network boundary. Do not silently promise the impossible.

### Backup restore / history rollback

Back up item identities, tombstones, stream state and writer metadata together. Restore into an isolated environment and test before operational acceptance. A database restore can roll revisions and watermarks backward; assign a new synchronization epoch before serving the restored production history so old cursors cannot hide missing state.

On epoch mismatch preserve local intents, increment the local sync-generation to fence all pre-recovery callbacks, fetch a full base and enter an explicit recovery/reconciliation path rather than blindly continuing a gapped old envelope sequence. Adopt an unfamiliar epoch only through this serialized recovery path, not from arbitrary late responses. A fresh writer origin can submit retained *unconfirmed* intents against the restored history, retaining original command dependency order and identity protections. Do not claim this recovers already-acknowledged post-backup edits whose only surviving copy was on the lost server. Define and test this maintenance path before shipping backup restoration; it is not ordinary conflict resolution.

## 11. Failure traces to use as implementation acceptance tests

These are **reasoned expected outcomes, not executed tests**.

| Scenario | Required outcome / protection |
|---|---|
| Edit commits, ACK lost; another device edits; first request retries | Stored watermark/receipt returns old confirmation without reapplying stale text/status. |
| Delete commits, ACK lost; foreign Undo restores; delete retries | Duplicate delete has no fresh existence effect; restored item remains live. A genuinely new later delete would remove it. |
| Undo commits, ACK lost; foreign delete commits; Undo retries | Duplicate Undo does not resurrect again. |
| Ordinary offline edit arrives months after delete | Tombstone wins; no identity creation; queue receives terminal no-op and settles. |
| Offline create X, drag X between known items, sync | CREATE precedes captured order; X remains manually placed; foreign unknown IDs are appended in current relative order. |
| A new item is created after an offline manual-order snapshot | It stays outside that command's known-ID list and is appended when created; no refreshed client snapshot is invented. |
| Held delete, unrelated text edit | The edit dispatches immediately; delete stays entirely absent from network envelopes until release. |
| Held delete, foreign delete, local Undo offline, foreign delete reaches server first | Durable RESTORE arrives last and restores same identity/time/payload. |
| Undo references several items, only some are foreign-deleted, order changed | Restore all as one fallback batch block; preserve all nonbatch relative order and foreign additions. |
| Hard kill during Undo window before any lifecycle handler | Already committed held record survives; new owner recovery releases without reopening Undo. |
| Hard kill after server commit, before local ACK settle | Replay exact persisted envelope; server deduplicates; authoritative pull settles it. |
| Two tabs dispatch simultaneously / old tab resumes | They send the same durable outstanding envelope or serialized next one; no conflicting payload for one number. |
| New tab opens while another visible tab owns Undo | Do not expire the live owner's window; orphan detection uses ownership, not tab startup alone. |
| Snapshot fallback while local edit/drag/Undo remains pending | Replace base only; reproject frozen pending intent; no age-based discard. |
| Password reset races queued authenticated write | Transaction-time generation check rejects writes ordered after reset; local intent survives for reauthentication. |
| Offline confirmed logout, late network callback, frozen second tab | Local generation fence prevents repopulation/resending; stale view purges before further use. |
| Restore old server backup while a client has a larger cursor/watermark | Epoch mismatch prevents false “up to date”; recovery retains unconfirmed local work and acknowledges backup recovery-point limits. |

Also test AC-13–16 and AC-35 with network capture/server assertions, not just disappearance from a second UI; AC-36 requires an explicit restore packet when a local held delete was canceled.

## 12. Feasibility gates and escalation policy

**No current need to ask the user to weaken the agreed offline/conflict/Undo behavior.** Permanent compact metadata and simple conditional restore placement resolve the difficult edge cases without a list CRDT.

Architecture work may proceed autonomously; raise a user-level decision only when a gate below actually fails or an additional guarantee is demanded:

| Gate | Action before escalating | Escalate only if |
|---|---|---|
| Host/storage | Read-only inspection of actual CPU architecture, memory, persistent filesystem, available disk and existing deployment conventions; do not infer this from the present tool container. | Existing hardware/storage cannot support the selected runtime/database or needs new infrastructure/permissions. No host inspection was performed in this review. |
| Foreground five-second sync | Test immediate send + approximately one-second foreground polling, batched replay, delta reads, full 10,000-ID reorder and visible application on the real devices; include backlog and concurrent clients. | The measured end-to-end bound fails despite straightforward batching/transport improvements on the existing setup. Do not relabel a percentile as the specified maximum. |
| Browser durability | Verify IndexedDB transaction-completion behavior, hard kill/reopen, quota failure handling, installation and origin stability on the specified Vivaldi/Android phone. Request persistent storage where appropriate; never age-prune. | The actual browser persistently evicts required data or cannot provide usable offline storage. Arbitrary browser-data clearing/device loss is not solved by a web outbox and is not promised by AC-40. |
| Secure stable origin | Verify HTTPS/trust and a stable same-origin deployment for installed app, storage and authentication. | Certificate/domain/VPN changes require new permissions or materially different infrastructure. |
| Metadata growth | Measure deleted-identity and writer-row size/churn. Retain small metadata while removing obsolete deleted text. | Hard storage limits require tombstone/writer retirement, which would need a new device-expiry/resynchronization contract. Do not introduce it silently. |
| Logout semantics | Implement generation fencing and online retirement where available; test AC-21 as written. | The user requires retroactive cancellation of already transmitted uncertain requests during offline logout. |
| Backup history | Exercise epoch detection and unconfirmed-intent recovery in the restore test. | A zero-loss guarantee beyond the manual backup recovery point is required; it needs stronger backup/replication policy, not a sync merge trick. |

Future multiple streams require stream-scoped records/queues; sharing adds authorization principals, not a new merge algorithm. Future image captions should be a payload extension behind item kind/content handling; do not build image upload or sharing now.

## Sources

External references ground only the database/browser primitives. Product behavior comes from the local v1.2 specification; the proposed protocol and its reasoned consequences are this review's design.

[1] `https://sqlite.org/isolation.html` — SQLite isolation, serialized writes and consistent read snapshots.

[2] `https://www.w3.org/TR/IndexedDB/` — W3C Indexed Database API 3.0 working draft, transaction scheduling/completion and durability hints. The retrieved document is a working draft, not a claimed final recommendation.

[3] `https://developer.chrome.com/docs/web-platform/page-lifecycle-api` — Chrome lifecycle guidance, hidden/discard/termination boundaries.

[4] `https://www.w3.org/TR/web-locks/` — W3C Web Locks working draft, same-origin context coordination; actual target-browser operation still needs verification.
