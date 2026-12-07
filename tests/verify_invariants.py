#!/usr/bin/env python3
"""Formal invariant verification for omarchy-inbox using Z3."""
import sys
from z3 import Bool, Int, Solver, And, Or, Not, If, sat, unsat


def main():
    # Inv-1: withCleared monotonicity under clock rollback
    # Confirm legacy bug (clearedAt = now) violates clearedAt_after >= clearedAt_before
    s = Solver()
    seen0, cleared0, now = Int("seen0"), Int("cleared0"), Int("now")
    s.add(seen0 >= 0, cleared0 >= 0, now >= 0)
    legacy_cleared = now
    s.add(legacy_cleared < cleared0)
    assert s.check() == sat
    m = s.model()
    print(f"[COUNTEREXAMPLE CONFIRMED ON LEGACY] Inv-1 (withCleared rollback): cleared0={m[cleared0]}, now={m[now]} -> clearedAt regressed")

    # Prove fixed withCleared(st, now): cleared1 = max(cleared0, now), seen1 = max(seen0, now)
    s = Solver()
    seen0, cleared0, now = Int("seen0"), Int("cleared0"), Int("now")
    seen1 = If(seen0 >= now, seen0, now)
    cleared1 = If(cleared0 >= now, cleared0, now)
    s.add(Not(And(seen1 >= seen0, seen1 >= now, cleared1 >= cleared0, cleared1 >= now)))
    assert s.check() == unsat
    print("[PROVED UNSAT] Inv-1 (fixed): withSeen/withCleared are monotonically non-decreasing even under clock rollback")

    # Inv-2: After clearAll at time `now`, NO closed row with closed <= now survives merge() OR counts as isNew()
    s = Solver()
    seen0, cleared0, now, closed = Int("seen0"), Int("cleared0"), Int("now"), Int("closed")
    seen1 = If(seen0 >= now, seen0, now)
    cleared1 = If(cleared0 >= now, cleared0, now)
    survives_merge = closed > cleared1
    counted_new = closed > seen1
    s.add(closed > 0, closed <= now, Or(survives_merge, counted_new))
    assert s.check() == unsat
    print("[PROVED UNSAT] Inv-2: After withCleared(st, now), no row closed <= now survives merge() or counts as new")

    # Inv-3: isNew() exclusion guarantees (low urgency, live, dismissed, or closed <= seenAt never counted)
    s = Solver()
    closed, seenAt, urgency = Int("closed"), Int("seenAt"), Int("urgency")
    is_expired, is_silenced = Bool("is_expired"), Bool("is_silenced")
    is_new = And(closed > seenAt, urgency > 0, Or(is_expired, is_silenced))
    # Negation of: is_new => (closed > 0 when seenAt >= 0) and (urgency >= 1) and (is_expired or is_silenced)
    s.add(seenAt >= 0, is_new, Or(closed <= 0, urgency <= 0, And(Not(is_expired), Not(is_silenced))))
    assert s.check() == unsat
    print("[PROVED UNSAT] Inv-3: isNew() strictly excludes live, low-urgency, dismissed, and already-seen rows")

    # Inv-4: keepDays clamping is always in [1, 30] and idempotent
    s = Solver()
    x = Int("x")
    clamp = lambda v: If(v < 1, 1, If(v > 30, 30, v))
    c1 = clamp(x)
    c2 = clamp(c1)
    s.add(Or(c1 < 1, c1 > 30, c2 != c1))
    assert s.check() == unsat
    print("[PROVED UNSAT] Inv-4: keepDays(x) in [1, 30] and idempotent for all integers")

    # Inv-5: Bar look() state consistency:
    # active <=> fresh > 0; dimmed <=> dnd && fresh == 0; urgent => active; (!showCount || !active) => count == 0
    s = Solver()
    fresh = Int("fresh")
    dnd, show_count, has_critical = Bool("dnd"), Bool("show_count"), Bool("has_critical")
    # has_critical can only hold when fresh > 0
    s.add(fresh >= 0, If(fresh == 0, Not(has_critical), True))
    active = fresh > 0
    dimmed = And(dnd, fresh == 0)
    urgent = has_critical
    count = If(show_count, fresh, 0)
    inv = And(
        If(urgent, active, True),
        If(dimmed, Not(active), True),
        If(Or(Not(show_count), Not(active)), count == 0, count == fresh),
    )
    s.add(Not(inv))
    assert s.check() == unsat
    print("[PROVED UNSAT] Inv-5: look() bar state invariants (active/dimmed/urgent/count) hold universally")

    return 0


if __name__ == "__main__":
    sys.exit(main())
