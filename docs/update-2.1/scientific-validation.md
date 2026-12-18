# Scientific validation

No scientific algorithm was added in this update, so there is nothing new to validate. The existing coordinate mapping (alignment column to ungapped position)
is exercised by `kat-shape.test.ts`, whose expected values (column 1325 = ungapped position 1308 with 17 gaps before it) come from the fixture's construction,
not from the code under test. Phase D is not started.
