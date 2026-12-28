/- The finite Boolean models share one coverage lemma. No solver, generated
   axiom or native evaluation is needed to check a concrete instance. -/
namespace FiniteCases

abbrev Facts (n : Nat) := Fin n → Bool

private def extend {n} (head : Bool) (tail : Facts n) : Facts (n + 1) :=
  Fin.cases head tail

def assignments : (n : Nat) → List (Facts n)
  | 0 => [Fin.elim0]
  | n + 1 => (assignments n).flatMap fun tail => [extend false tail, extend true tail]

theorem covers {n} (facts : Facts n) : facts ∈ assignments n := by
  induction n with
  | zero =>
    apply List.mem_singleton.mpr
    funext i
    exact Fin.elim0 i
  | succ n ih =>
    let tail : Facts n := fun i => facts i.succ
    have splitFacts : facts = extend (facts 0) tail := by
      funext i
      cases i using Fin.cases <;> rfl
    apply List.mem_flatMap.mpr
    refine ⟨tail, ih tail, ?_⟩
    rw [splitFacts]
    cases facts 0 <;> simp

end FiniteCases

open FiniteCases

/- The contract and the JSX projection supply separate lists. Numbers refer to
   the same name, slot segment and predicate tables in the accompanying input.
   Occurrences stay in lists because duplicates are evidence. -/
namespace Composition

structure Place where
  part : Nat
  owner : Option Nat
  slot : List Nat
  deriving DecidableEq

structure Clause (n : Nat) where
  place : Place
  guards : List (Fin n × Bool)

def active {n} (rules : List (Clause n)) (facts : Facts n) : List Place :=
  (rules.filter fun r => r.guards.all fun (i, value) => facts i == value).map Clause.place

def named (parts : List Place) (name : Nat) :=
  parts.filter fun p => p.part == name

/-- An owner must have a unique occurrence and a finite path to the root. -/
inductive Rooted (parts : List Place) : Option Nat → Prop where
  | root : Rooted parts none
  | step {name p} : named parts name = [p] → Rooted parts p.owner → Rooted parts (some name)

/-- Each active name occurs once at the required address. No observed occurrence
    is allowed unless it is active in the independent contract. -/
def Exact (expected observed : List Place) : Prop :=
  (∀ p ∈ expected, named expected p.part = [p] ∧ named observed p.part = [p] ∧
    Rooted expected p.owner) ∧
  (∀ p ∈ observed, p ∈ expected)

def Conforms {n} (contract model : List (Clause n)) : Prop :=
  ∀ facts : Facts n, Exact (active contract facts) (active model facts)

private def reachesRoot (parts : List Place) : Nat → Option Nat → Bool
  | _, none => true
  | 0, some _ => false
  | fuel + 1, some name =>
    match named parts name with
    | [p] => reachesRoot parts fuel p.owner
    | _ => false

private theorem reachesRoot_sound (parts : List Place) (fuel : Nat) (owner : Option Nat)
    (ok : reachesRoot parts fuel owner = true) : Rooted parts owner := by
  induction fuel generalizing owner with
  | zero =>
    cases owner with
    | none => exact .root
    | some => contradiction
  | succ fuel ih =>
    cases owner with
    | none => exact .root
    | some name =>
      simp only [reachesRoot] at ok
      split at ok
      · exact .step (by assumption) (ih _ ok)
      · contradiction

private def checkCase (expected observed : List Place) : Bool :=
  expected.all (fun p =>
    decide (named expected p.part = [p]) && decide (named observed p.part = [p]) &&
      reachesRoot expected expected.length p.owner) &&
  observed.all (fun p => decide (p ∈ expected))

private theorem case_sound (expected observed : List Place)
    (ok : checkCase expected observed = true) : Exact expected observed := by
  simp only [checkCase, Bool.and_eq_true, List.all_eq_true, decide_eq_true_eq] at ok
  refine ⟨?_, ok.2⟩
  intro p hp
  obtain ⟨⟨declared, found⟩, path⟩ := ok.1 p hp
  exact ⟨declared, found, reachesRoot_sound _ _ _ path⟩

def check {n} (contract model : List (Clause n)) : Bool :=
  (assignments n).all fun facts => checkCase (active contract facts) (active model facts)

/-- Soundness covers every Boolean assignment, including ones a particular UI
    cannot reach. It assumes the projection faithfully represents the source. -/
theorem sound {n} (contract model : List (Clause n)) (ok : check contract model = true) :
    Conforms contract model := by
  intro facts
  exact case_sound _ _ (List.all_eq_true.mp ok facts (covers facts))

/-- Exactness forces equality even for a name absent in this assignment. -/
theorem Exact.same {expected observed : List Place} (ok : Exact expected observed)
    (name : Nat) : named expected name = named observed name := by
  by_cases present : ∃ p ∈ expected, p.part = name
  · obtain ⟨p, hp, rfl⟩ := present
    obtain ⟨declared, found, _⟩ := ok.1 p hp
    exact declared.trans found.symm
  · have absent (xs : List Place) (subset : ∀ p ∈ xs, p ∈ expected) : named xs name = [] := by
      apply List.eq_nil_iff_forall_not_mem.mpr
      intro p member
      obtain ⟨inXs, sameName⟩ := List.mem_filter.mp member
      exact present ⟨p, subset p inXs, eq_of_beq sameName⟩
    exact (absent expected (fun _ h => h)).trans (absent observed ok.2).symm

/-- A single concrete disagreement disproves universal conformance. -/
theorem refute {n} (contract model : List (Clause n)) (facts : Facts n) (name : Nat)
    (bad : named (active contract facts) name ≠ named (active model facts) name) :
    ¬ Conforms contract model :=
  fun h => bad ((h facts).same name)

/-- Several variants may have the same meaning. Only different meanings must
    exclude one another. Check that every case admits a matching example too. -/
structure Scenario where
  meaning : Nat
  required : List Place
  deriving DecidableEq

def Separated (xs : List Scenario) : Prop :=
  (∀ a ∈ xs, Exact a.required a.required) ∧
  ∀ a ∈ xs, ∀ b ∈ xs, ∀ observed : List Place,
    Exact a.required observed → Exact b.required observed → a.meaning = b.meaning

def separates (names : List Nat) (xs : List Scenario) : Bool :=
  xs.all fun a => checkCase a.required a.required && xs.all fun b =>
    a.meaning == b.meaning ||
    names.any fun k => decide (named a.required k ≠ named b.required k)

theorem separation_sound (names : List Nat) (xs : List Scenario)
    (ok : separates names xs = true) : Separated xs := by
  simp only [separates, List.all_eq_true, Bool.and_eq_true] at ok
  constructor
  · intro a ha
    exact case_sound _ _ (ok a ha).1
  · intro a ha b hb observed left right
    have pair := (ok a ha).2 b hb
    rcases Bool.or_eq_true_iff.mp pair with eq | apart
    · exact eq_of_beq eq
    · obtain ⟨k, _, diff⟩ := List.any_eq_true.mp apart
      have ne : named a.required k ≠ named b.required k := of_decide_eq_true diff
      exact (ne ((left.same k).trans (right.same k).symm)).elim

/-- One tree satisfying two distinct meanings is a counterexample. -/
theorem collision (xs : List Scenario) (a b : Scenario)
    (bad : a ∈ xs ∧ b ∈ xs ∧ a.meaning ≠ b.meaning ∧
      checkCase a.required b.required = true ∧ checkCase b.required b.required = true) :
    ¬ Separated xs := by
  obtain ⟨ha, hb, ne, left, right⟩ := bad
  exact fun h => ne (h.2 a ha b hb b.required (case_sound _ _ left) (case_sound _ _ right))

end Composition

namespace Memo

/-- A true bit means that input changed by strict comparison. -/
def Safe {n} (reuse : Facts n → Bool) (observed : List (Fin n)) : Prop :=
  ∀ facts, reuse facts = true → ∀ i ∈ observed, facts i = false

def check {n} (reuse : Facts n → Bool) (observed : List (Fin n)) : Bool :=
  (assignments n).all fun facts =>
    if reuse facts then observed.all (fun i => !facts i) else true

theorem sound {n} (reuse : Facts n → Bool) (observed : List (Fin n))
    (ok : check reuse observed = true) : Safe reuse observed := by
  intro facts reused i member
  have unchanged := List.all_eq_true.mp ok facts (covers facts)
  simp only [reused, ite_true, List.all_eq_true, Bool.not_eq_true'] at unchanged
  exact unchanged i member

theorem refute {n} (reuse : Facts n → Bool) (observed : List (Fin n))
    (facts : Facts n) (i : Fin n)
    (bad : reuse facts = true ∧ i ∈ observed ∧ facts i = true) : ¬ Safe reuse observed := by
  intro safe
  have kept := safe facts bad.1 i bad.2.1
  exact Bool.false_ne_true (kept.symm.trans bad.2.2)

end Memo

namespace Quantity

inductive Level | zero | one | two deriving DecidableEq
inductive Action | increment | decrement | reset | disable | enable

structure State where
  shown : Level
  stored : Level
  disabled : Bool
  deriving DecidableEq

/-- The only predecessor states needed for induction have shown = stored. -/
abbrev Table := Level → Bool → Action → State

def goal (q : Level) (disabled : Bool) (action : Action) : State :=
  let value := match action, disabled, q with
    | .reset, _, _ => Level.zero
    | .increment, false, .zero => .one
    | .increment, false, _ => .two
    | .decrement, false, .two => .one
    | .decrement, false, _ => .zero
    | _, _, _ => q
  let flag := match action with
    | .disable => true
    | .enable => false
    | _ => disabled
  ⟨value, value, flag⟩

def accepts (table : Table) (q : Level) (disabled : Bool) : List Action → Bool
  | [] => true
  | a :: rest =>
    let next := table q disabled a
    decide (next = goal q disabled a) && accepts table next.shown next.disabled rest

/-- Every finite trace from the enabled, zero-valued start has the declared
    effects and keeps the displayed and stored values equal at every step. -/
def Safe (table : Table) := ∀ trace, accepts table .zero false trace = true

theorem sound (table : Table) (closed : ∀ q d a, table q d a = goal q d a) :
    Safe table := by
  have all (trace : List Action) (q : Level) (d : Bool) : accepts table q d trace = true := by
    induction trace generalizing q d with
    | nil => rfl
    | cons a rest ih => simp only [accepts, closed, decide_true, ih, Bool.and_self]
  exact fun trace => all trace .zero false

theorem refute (table : Table) (trace : List Action)
    (bad : accepts table .zero false trace = false) : ¬ Safe table :=
  fun h => Bool.false_ne_true (bad.symm.trans (h trace))

end Quantity

/- One slot independently observes one destination. The input is a complete
   rectangular table, not executable UI code. Repeated choices are allowed. -/
namespace Assignments

structure Row where
  expected : Nat
  outcomes : List Bool

def valid (width : Nat) (r : Row) : Bool :=
  decide (r.expected < width) &&
    r.outcomes == (List.range width).map (fun j => decide (j = r.expected))

def check (width : Nat) (rows : List Row) : Bool :=
  decide (2 ≤ width) && !rows.isEmpty && rows.all (valid width)

abbrev Selection (width : Nat) (rows : List Row) := Fin rows.length → Fin width

def Passes (row : Row) (j : Nat) : Prop := row.outcomes[j]? = some true

def Intended {width : Nat} {rows : List Row} (a : Selection width rows) : Prop :=
  ∀ i, (a i).val = rows[i].expected

def Accepts {width : Nat} {rows : List Row} (a : Selection width rows) : Prop :=
  ∀ i, Passes rows[i] (a i).val

structure Adequate (width : Nat) (rows : List Row) : Prop where
  exactRow : ∀ (i : Fin rows.length) (j : Fin width),
    Passes rows[i] j.val ↔ j.val = rows[i].expected
  inhabited : ∃ a : Selection width rows, Accepts (rows := rows) a
  exactScreen : ∀ a : Selection width rows,
    Accepts (rows := rows) a ↔ Intended (rows := rows) a
  necessary : ∀ k : Fin rows.length, ∃ a : Selection width rows,
    ¬ Intended (rows := rows) a ∧ ∀ i, i ≠ k → Passes rows[i] (a i).val

theorem sound {width : Nat} {rows : List Row} (ok : check width rows = true) :
    Adequate width rows := by
  simp only [check, Bool.and_eq_true, decide_eq_true_eq, List.all_eq_true] at ok
  have size := ok.1.1
  have row (i : Fin rows.length) : valid width rows[i] = true :=
    ok.2 rows[i] (List.getElem_mem _)
  have bound (i : Fin rows.length) : rows[i].expected < width := by
    exact of_decide_eq_true (Bool.and_eq_true_iff.mp (row i)).1
  have exactRow (i : Fin rows.length) (j : Fin width) :
      Passes rows[i] j.val ↔ j.val = rows[i].expected := by
    have data := eq_of_beq (Bool.and_eq_true_iff.mp (row i)).2
    unfold Passes
    rw [data, List.getElem?_map, List.getElem?_eq_getElem (by simp)]
    simp
  let expected : Selection width rows := fun i => ⟨rows[i].expected, bound i⟩
  refine ⟨exactRow, ⟨expected, fun i => (exactRow i (expected i)).mpr rfl⟩, ?_, ?_⟩
  · intro a
    exact forall_congr' (fun i => exactRow i (a i))
  · intro k
    let different : Fin width := if rows[k].expected = 0 then ⟨1, by omega⟩ else ⟨0, by omega⟩
    have ne : different.val ≠ rows[k].expected := by
      dsimp [different]
      split <;> simp <;> omega
    let changed : Selection width rows := fun i => if i = k then different else expected i
    refine ⟨changed, ?_, ?_⟩
    · intro h
      exact ne (by simpa [changed] using h k)
    · intro i away
      exact (exactRow i (changed i)).mpr (by simp [changed, away, expected])

theorem refute {width : Nat} {rows : List Row} (i : Fin rows.length) (j : Fin width)
    (bad : ¬ (Passes rows[i] j.val ↔ j.val = rows[i].expected)) : ¬ Adequate width rows :=
  fun h => bad (h.exactRow i j)

end Assignments
