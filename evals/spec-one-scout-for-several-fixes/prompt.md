Since the upgrade the SMM notifications come out blank and activity names show up as Reference(uri=...). Let's get them fixed.

What I know: the v8 upgrade turned concept and domain-value nodes into references, and both worked before it. Planning notifications broke the same way and were fixed in #855. I think it is one cause.

Scout it and tell me what you find. Do not write the specs yet.
