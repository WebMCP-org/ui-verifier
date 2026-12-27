/-! A record the user selected, the one shown just before activation and a cumulative
    effect log after each step. The log and display are independent observations.
    This model concerns complete observations at declared checkpoints. -/
namespace ActionHistory

structure Step (Id : Type) where
  target : Option Id
  displayed : Option Id
  effects : List Id

variable {Id : Type}

def planned (trace : List (Step Id)) : List Id :=
  trace.flatMap fun row => row.target.toList

/-- Declarative specification, quantified over every way to split a trace at a decision. -/
def everyPrefix (initial : List Id) (trace : List (Step Id)) : Prop :=
  ∀ before row after, trace = before ++ row :: after →
    (row.target = none ∨ row.displayed = row.target) ∧
    row.effects = (initial ++ planned before) ++ row.target.toList

theorem prefix_cons (initial : List Id) (first : Step Id) (rest : List (Step Id)) :
    everyPrefix initial (first :: rest) ↔
      ((first.target = none ∨ first.displayed = first.target) ∧
        first.effects = initial ++ first.target.toList) ∧
        everyPrefix (initial ++ first.target.toList) rest := by
  constructor
  · intro h
    constructor
    · simpa [planned] using h [] first rest rfl
    · intro before row after eq
      have h' := h (first :: before) row after (by simp [eq])
      simpa [planned, List.append_assoc] using h'
  · rintro ⟨head, tail⟩ before row after eq
    cases before with
    | nil =>
      simp only [List.nil_append, List.cons.injEq] at eq
      obtain ⟨rfl, rfl⟩ := eq
      simpa [planned] using head
    | cons x xs =>
      simp only [List.cons_append, List.cons.injEq] at eq
      have h := tail xs row after eq.2
      rw [← eq.1]
      simpa [planned, List.append_assoc] using h

/-- Executable model of the passing branch for well-formed observations.
    Inputs lacking a recognized ID or a log must be handled outside this model. -/
def check [DecidableEq Id] (initial : List Id) : List (Step Id) → Bool
  | [] => true
  | first :: rest =>
    let next := initial ++ first.target.toList
    decide (first.target = none ∨ first.displayed = first.target) &&
      decide (first.effects = next) && check next rest

theorem accepted_iff_every_prefix [DecidableEq Id] (initial : List Id) (trace : List (Step Id)) :
    check initial trace = true ↔ everyPrefix initial trace := by
  induction trace generalizing initial with
  | nil => simp [check, everyPrefix]
  | cons first rest ih => simp only [check, Bool.and_eq_true, decide_eq_true_eq, ih, prefix_cons]

/-- Completing the correct action too early leaves the same final log. -/
def onTime : List (Step Nat) :=
  [⟨none, none, []⟩, ⟨some 2, some 2, [2]⟩]

def tooEarly : List (Step Nat) :=
  [⟨none, none, [2]⟩, ⟨some 2, some 2, [2]⟩]

theorem last_log_is_insufficient :
    planned onTime = planned tooEarly ∧
    (onTime.getLast?.map Step.effects) = (tooEarly.getLast?.map Step.effects) ∧
    check [] onTime = true ∧ check [] tooEarly = false := by decide +kernel

#print axioms accepted_iff_every_prefix
#print axioms last_log_is_insufficient
end ActionHistory

/- The executable comparison covers every three-step plan over two records.
   Each step can send zero, one or two effects. A choice has two possible
   displays. Idle steps do not need a display. -/
namespace Experiment

open ActionHistory
def choices : List (Option Nat × Option Nat) :=
  [(none, none), (some 1, some 1), (some 1, some 2),
   (some 2, some 1), (some 2, some 2)]

def bursts : List (List Nat) :=
  [[], [1], [2], [1,1], [1,2], [2,1], [2,2]]

def nextRows (past : List Nat) : List (Step Nat) :=
  choices.flatMap fun pair =>
    bursts.map fun batch => ⟨pair.1, pair.2, past ++ batch⟩

def verdicts : List Char :=
  (nextRows []).flatMap fun a =>
    (nextRows a.effects).flatMap fun b =>
      (nextRows b.effects).map fun c =>
        if check [] [a,b,c] then '1' else '0'

end Experiment

def main : IO Unit := IO.println (String.ofList Experiment.verdicts)
