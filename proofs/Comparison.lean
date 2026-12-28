/- Requires FiniteCases from Verifier.lean. Each row lists exactly the repeatable
   signals that differed for one pair of stories. Identical rows can be shared.
   A basis is any set of signals that suffices to distinguish all pairs. -/
namespace ScreenEvidence

def Separates {n} (rows : List (List (Fin n))) (use : FiniteCases.Facts n) : Prop :=
  ∀ row ∈ rows, ∃ index ∈ row, use index = true

def ContainsBasis {n} (options : List (List (Fin n))) (use : FiniteCases.Facts n) : Prop :=
  ∃ option ∈ options, ∀ index ∈ option, use index = true

def check {n} (rows options : List (List (Fin n))) : Bool :=
  (FiniteCases.assignments n).all fun use =>
    (rows.all fun row => row.any use) == (options.any fun option => option.all use)

theorem sound {n} {rows options : List (List (Fin n))} (verified : check rows options = true) :
    ∀ chosen, Separates rows chosen ↔ ContainsBasis options chosen := by
  intro chosen
  have result : (rows.all fun row => row.any chosen) = (options.any fun option => option.all chosen) :=
    eq_of_beq (List.all_eq_true.mp verified chosen (FiniteCases.covers chosen))
  have agree := congrArg (fun value => value = true) result
  simpa only [Separates, ContainsBasis, List.all_eq_true, List.any_eq_true, eq_iff_iff] using agree

/-- Removing any selected measurement loses at least one distinction. -/
def Essential {n} (rows options : List (List (Fin n))) : Prop :=
  ∀ option ∈ options, ∀ i ∈ option, ∃ row ∈ rows, ∀ j ∈ row, j ∈ option → j = i

end ScreenEvidence
