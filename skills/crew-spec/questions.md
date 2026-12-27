# Questions, for when the person wants to be asked

Only when they said yes to being grilled, or asked for it, and no grilling skill
is installed. Otherwise look it up, or put a guess under **I assumed**.

Pick three to five for this kind of work, skip any the conversation or the scout
has answered, and number them. "I don't know" is a fine answer. When they say
go, stop asking.

**What changed.**
1. Did something change recently that this work is a consequence of — an
   upgrade, a migration, a rename, a data type or schema changing shape?
2. When did it last work, and what happened in between?

**Have we been here before.**
3. Have you fixed something like this already, here or in another project?
   Where — a PR, a branch, a commit?
4. Is there a helper, pattern or convention for this that the fix should use?
5. Do you think these are symptoms of one cause, or separate problems?

**Where it shows.**
6. How do you see it fail — which screen, workflow, command or error?
7. Which part of the code do you suspect, and which are you sure is fine?

**What done means.**
8. How will you know it is fixed, and where can that be seen — tests, a local
   run, staging, a person clicking through?
9. What data or setup does it need to reproduce?

**Limits.**
10. What must not change — behaviour, a file, a contract other code relies on?
11. Is anyone else working in this area right now?

Pick by shape. A regression wants 1, 2, 3 and 6. Several fixes want 1, 3 and 5.
A feature in an existing system wants 4, 7 and 10. Question 8 earns its place
almost always.
