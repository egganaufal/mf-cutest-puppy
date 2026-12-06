# Strategy — Draw the Cutest Puppy

The judge is an AI that compares pairs of puppy images and picks the cuter one
at first glance, weighing (1) cuteness at first glance, (2) craft, (3)
originality, (4) theme fit. This entry optimizes for that order:

1. **First-glance cuteness above all.** One big face, filling the frame, with
   oversized glossy eyes, floppy ears, a tiny nose, a smile and a tongue out.
   No text, no clutter competing with the face.
2. **Craft.** Clean vector-style shapes with smooth anti-aliased edges
   (2x supersampling), a warm coordinated palette, and small finishing details
   (bow, collar with heart tag, blush, sparkles, daisies) that reward a second
   look without distracting from the first.
3. **Originality.** A distinctive character — caramel eye patch, pink bow,
   heart-tag collar — rather than a generic puppy silhouette.
4. **Theme fit.** Unmistakably a cute puppy, drawn entirely with code.

The program is deterministic and self-contained: it writes exactly one file,
`/output/entry.png` (1024×1024 PNG, well under the 1 MiB gate), with no
network and no extra output.
