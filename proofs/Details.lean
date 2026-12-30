/- A request is a visit, not a record. Reopening a record may issue a
   different request. The display starts empty. Only a delivered reply can
   populate it. Cancellation of an older request leaves the display alone. -/
namespace Details

abbrev Gate (n : Nat) := Fin n → Fin n → Bool
inductive Event (n : Nat) where
  | select (key : Fin n)
  | deliver (key : Fin n)
  | cancel (key : Fin n)

variable {n : Nat}
abbrev View (n : Nat) := Fin n × Option (Fin n)

def run (gate : Gate n) (v : View n) : List (Event n) → View n
  | [] => v
  | .select k :: rest => run gate (k, none) rest
  | .deliver k :: rest => run gate (v.1, if gate v.1 k then some k else v.2) rest
  | .cancel _ :: rest => run gate v rest

/-- Specification remembers only the last selection and whether it arrived.
    It never reads the gate or maintains a separate displayed request. -/
def expected (current : Fin n) (arrived : Bool) : List (Event n) → View n
  | [] => (current, if arrived then some current else none)
  | .select k :: rest => expected k false rest
  | .deliver k :: rest => expected current (arrived || decide (current = k)) rest
  | .cancel _ :: rest => expected current arrived rest

def Safe (gate : Gate n) : Prop :=
  ∀ start trace, run gate (start, none) trace = expected start false trace

def check (gate : Gate n) : Bool :=
  (List.finRange n).all fun current =>
    (List.finRange n).all fun incoming => gate current incoming == decide (current = incoming)

theorem sound (gate : Gate n) (ok : check gate = true) : Safe gate := by
  have exactGate : ∀ a b, gate a b = decide (a = b) := by
    simpa [check, List.all_eq_true] using ok
  have invariant : ∀ (trace : List (Event n)) (current : Fin n) (arrived : Bool),
      run gate (current, if arrived then some current else none) trace =
        expected current arrived trace := by
    intro trace
    induction trace with
    | nil => intros; rfl
    | cons e rest ih =>
      intro current arrived
      cases e with
      | select key => exact ih key false
      | cancel key => exact ih current arrived
      | deliver key =>
        by_cases same : current = key
        · subst key
          simpa [run, expected, exactGate] using ih current true
        · simpa [run, expected, exactGate, same] using ih current arrived
  intro start trace
  exact invariant trace start false

/-- A wrongly rejected current reply or a stale reply accepted after switching
    gives a concrete refutation, independently of any longer schedule. -/
theorem refute (gate : Gate n) (current incoming : Fin n)
    (bad : gate current incoming ≠ decide (current = incoming)) : ¬ Safe gate := by
  intro safe
  by_cases same : current = incoming
  · subst incoming
    have h := safe current [.deliver current]
    simp [run, expected] at h
    simp [h] at bad
  · have h := safe incoming [.select current, .deliver incoming]
    simp [run, expected, same] at h
    simp [h, same] at bad
end Details
