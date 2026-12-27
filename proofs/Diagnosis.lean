/- An observed check has an identity, a measured coverage count and a cause.
   Zero means a pass. The input encoder refuses incomplete observations.
   The runner's edit and activation witness are private to the experiment. -/
namespace Diagnosis

structure Reading where
  checkId : Nat
  coverage : Nat
  cause : Nat
  deriving DecidableEq

structure Case where
  story : Nat
  defects : List Nat
  results : List Reading
  deriving DecidableEq

def green (c : Case) : Bool := c.results.all (fun r => r.cause == 0)

def Correct (cases : List Case) : Prop :=
  ∀ c ∈ cases, (green c = true ↔ c.defects = [])

def check (cases : List Case) : Bool :=
  cases.all fun c => green c == c.defects.isEmpty

theorem sound {cases : List Case} (ok : check cases = true) : Correct cases := by
  intro c member
  have same : green c = c.defects.isEmpty := eq_of_beq (List.all_eq_true.mp ok c member)
  rw [same]
  simp

theorem refute {cases : List Case} (c : Case)
    (bad : c ∈ cases ∧ ¬ (green c = true ↔ c.defects = [])) : ¬ Correct cases :=
  fun h => bad.2 (h c bad.1)

/-- Could any reader of the story and its complete check results always
    recover the exact list of planted defects, without observing the edits? -/
def Identifiable (cases : List Case) : Prop :=
  ∃ diagnose : Nat → List Reading → List Nat, ∀ c ∈ cases,
    diagnose c.story c.results = c.defects

theorem collision {cases : List Case} (a b : Case)
    (witness : a ∈ cases ∧ b ∈ cases ∧ a.story = b.story ∧ a.results = b.results ∧
      a.defects ≠ b.defects) : ¬ Identifiable cases := by
  rintro ⟨diagnose, covers⟩
  obtain ⟨ha, hb, story, readings, different⟩ := witness
  apply different
  calc
    a.defects = diagnose a.story a.results := (covers a ha).symm
    _ = diagnose b.story b.results := by rw [story, readings]
    _ = b.defects := covers b hb

end Diagnosis
