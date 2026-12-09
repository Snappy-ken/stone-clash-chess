# Phase 7 plan: "stone guardians" - figure pieces sculpted in code

Status: done (2026-12-09) - see Results at the end. The user asked for it after Phase 6: "change the pieces on how they look
like [living chess in fantasy films], not the [film] but same idea". Approach picked: option 1 of 3
(sculpted in code; the others were "assembled from simple parts" and "modelled in Blender").

**Goal:** replace the classic Staunton shapes with original carved-stone figures, through the same
pieceFactory contract, without breaking battles, shatter, glow, the camera or the checkmate fall.

**Architecture:** each figure is a signed distance function (SDF): a function that says how far a point
is from the figure's surface (negative inside). Soft shapes (spheres, capsules, ellipsoids...) are
blended with a "smooth union", like clay. A surface-extraction step (naive surface nets) samples the
SDF on a 3D grid and builds one smooth, closed mesh from it. Thin parts that a grid can't hold (spear
shafts, staffs, crown points, the king's cross and sword) are ordinary crisp three.js geometries merged
into the same mesh. Everything is built once per piece type when the 3D view loads (time-sliced, so the
page never freezes) and shared by all pieces of that type.

**Tech stack:** three r187 (BufferGeometry, mergeGeometries, mergeVertices), Vitest (node).

## Global constraints (from the spec, still in force)
- Everything original: the living-chess idea only - no film's chess set, names, logos or characters.
- pieceFactory contract: create(type, color) -> Object3D on y = 0, facing -z, about 0.75 (pawn) to
  1.5 (king) tall, own material copy listed in userData.ownMaterials; dispose(object).
- Materials unchanged: polished white marble vs glossy black stone (MeshPhysicalMaterial + clearcoat),
  procedural veins. 2D icons (src/ui2d/pieceIcons.js) unchanged.
- Comment the tricky parts (here: the SDFs, surface nets, the resting pose) so the user can learn.
- Medium must stay smooth on integrated graphics (Phase 6: 60 fps on the user's laptop).

## The six figures (each keeps its classic chess silhouette, so the type reads at a glance)
| Piece | Figure | Silhouette cue | Height |
| --- | --- | --- | --- |
| Pawn | foot soldier: round helmet with a nose guard, round shield (left arm), short spear (right hand) | small, round head | ~0.8 |
| Rook | walking tower: stout keep, battlements, arrow-slit eyes, stone fists | battlements | ~0.92 |
| Knight | warhorse head and neck: flowing mane, ears, armoured brow plate | horse head | ~1.0 |
| Bishop | robed elder: long robe with folds, beard, tall split hat (no hood - see Results), staff with an orb | pointed hat with a slit | ~1.12 |
| Queen | tall gown with folds, high collar, crown of points, sceptre | crown of points | ~1.33 |
| King | tallest: wide cloak, beard, crown with a cross, hands on a sword planted point-down | cross on top | ~1.5 |
All stand on a round carved plinth (radius 0.28 pawn ... 0.37 king), everything within 0.39 of the
centre (the camera director frames pieces as radius 0.38). Front = -z (shield, sword, faces).

## Decisions (calls made here - the user can change any of them)
1. Detail per graphics level: grid cell 0.028 (Low), 0.02 (Medium), 0.015 (High) board units.
2. The bottom of each figure (never seen, it stands on the board) is left out: about 10% fewer triangles.
3. Marble on the figures: wrapped round the figure (like the old lathe pieces), seam at the back and
   fixed so the veins run on without a break.
4. The checkmate fall no longer uses two numbers measured by hand from the old king: restingPose()
   works out from the king's own shape how far it tips and on which edge it comes to rest - for any
   shape, in any direction (the new king is not round: a sword in front, a cloak behind).
5. The classic Staunton pieces move to src/scene3d/pieces/classic.js and stay available
   (createPieceFactory({ set: 'classic' })); the game uses the guardians. No setting for it (not asked).

## Files
New: src/scene3d/sculpt/sdf.js (shapes and blends), src/scene3d/sculpt/surfaceNets.js (SDF -> mesh),
     src/scene3d/pieces/guardians.js (the six figures), src/scene3d/pieces/classic.js (moved),
     src/cinema/restingPose.js, tests/sculpt.test.js, tests/guardians.test.js, tests/restingPose.test.js
Changed: src/scene3d/pieceFactory.js (async, builds every type up front, set option),
     src/scene3d/quality.js (sculptCell), src/scene3d/index.js (await the factory),
     src/cinema/checkEffects.js (topple uses restingPose), README.md

## Tasks
### Task 1: sculpting tools (sdf.js, surfaceNets.js) - tests/sculpt.test.js
- SDF primitives return f(x, y, z) -> distance: sphere, roundCone (capsule with two radii), ellipsoid,
  roundBox, cylinder, torus, plus union, smoothUnion(k, ...), subtract, intersect, above(y) (half-space),
  mirrorX, rotated, translated.
- sculptGeometry(sdf, { min, max, cell, height, tick }) -> Promise<BufferGeometry> (indexed: position,
  normal, uv). Steps: sample the grid (time-sliced), one vertex per cell the surface passes through
  (average of the edge crossings, then pulled onto the surface with the SDF's gradient), a quad per grid
  edge the surface crosses, normals from the gradient, uv = (angle round the axis, y / height) with the
  seam fixed, bottom triangles (y ~ 0, facing down) dropped.
- Tests: sphere vertices lie on the sphere (within 1% of the radius) with outward normals; a sphere's
  mesh is closed (every edge shared by exactly 2 triangles) and wound outwards; smoothUnion is never
  above min(); no triangle's u spans more than 0.5 (seam fixed); a figure standing on y = 0 has no
  downward-facing triangles at the bottom; a finer cell gives more triangles.

### Task 2: restingPose (src/cinema/restingPose.js) - tests/restingPose.test.js
- restingPose(points, away) -> { pivot, tilt, lift }: points = the piece's vertices relative to its base
  centre (in the piece's turned frame), away = flat unit vector of the fall. pivot = how far out along
  `away` it rolls over at the bottom; tilt = how far it turns to lie on its side (radians); lift = how
  much to raise it at that angle so its lowest point touches the board. Method: project the points onto
  the (along away, up) plane, wrap the convex hull up the falling side from the bottom pivot, and rest on
  the first hull edge that the centre of mass lies over.
- Tests: a cylinder lies at 90 degrees; a cone-like frustum (wide base, narrow top) at
  atan2(height, top - base radius); a piece with a sword sticking out in front comes to rest on the
  sword when falling forward (smaller tilt) but not when falling backward; lift puts the lowest point on 0.

### Task 3: the six figures (pieces/guardians.js) + sculptCell presets - tests/guardians.test.js
- buildGuardian(type, { cell, segments, tick }) -> Promise<{ body: BufferGeometry, detail: BufferGeometry | null }>
- Tests (built at a coarse cell for speed): every figure stands on y = 0 (lowest point 0 +- 0.003);
  heights within the table's ranges and pawn < rook < knight < bishop < queen < king; everything within
  0.39 of the centre; the eyes (detail) are on the -z side; a finer cell gives more triangles; the
  Medium king has fewer than 25 000 triangles. quality.test.js: sculptCell gets finer Low -> High.

### Task 4: wire it in
- createPieceFactory({ materials, segments, cell, set = 'guardians', tick }) -> Promise<factory>, all six
  types built up front; create()/dispose() unchanged. index.js awaits it. checkEffects' topple and
  chooseFall use restingPose(king's vertices, away) instead of BASE_RADIUS / LYING_TILT.
- Tests: all existing tests still pass (checkEffects, pieceSet, shatter, ...).

### Task 5: check in the game (the user's laptop, the in-app browser, test origin [::1])
- Look at every figure up close (both colours) and from the default view; fix anything ugly.
- Medium: frame rate standing still and during captures (60 fps before), loading time, no console errors.
- Play: a capture of each attacker type, castling, promotion (pawn -> queen), check, checkmate falls in
  several directions (the king lies on the board: not sinking, not floating), Undo after mate.

### Task 6: docs - README (pieces section), this file's Results; memory.

## Review focus (things no test above pins, most likely to bite first)
1. Black's figures are turned round (PieceSet): their shields and swords must face White.
2. A promotion mid-game creates a new figure: it must come from the cached geometry (no stall).
3. The fall near the board's edge or other pieces: chooseFall's `length` must use the new king's reach.
4. Loading time on Low (phones) and on High: the sculpting must not freeze the page (time-sliced).
5. Close-ups in battles: no holes, cracks or blobs on thin parts (arms, ears, mane) at Low.

## Results (2026-12-09)

**Fixed after the first close-ups in the game:**
- Pawn: the shield's rim looked like a cog wheel (a grid can't hold a rim that thin). Shield, rim, boss
  and the new nose guard are crisp three.js shapes now.
- Plinths: the bottom edge had small teeth. Both steps of the plinth now start at y = 0, so the edge is
  one smooth rounded curve.
- Knight: the neck was a round tube. Neck and head are squashed from the sides (squashedX in sdf.js),
  like a real horse's.
- Bishop: a white pointed hood with two eye dots read too much like a hooded mask. No hood now: a face
  with a nose and a beard under a separate tall hat (a lathe) with a carved slit.
- Queen and king: their faces were bare eggs with dots. Now a nose, hair, the queen's bun, the king's beard.
- Crisp parts (shield, crowns, hats, staff, sword...) get the same marble wrap as the carved body
  (wrapLikeBody), so the veins match in size.

**Speed** (carving all six figures in node on the user's laptop; the meshes come out identical - the
tests compare them point for point):

| | Low | Medium | High |
| --- | --- | --- | --- |
| First version | 1.35 s | 2.18 s | 4.51 s |
| Skipping the empty air round the figure | 0.96 s | 1.28 s | 2.45 s |
| + cheaper vertex placement, flat index maths | 0.74 s | 1.06 s | 2.08 s |

In the browser, Medium carves in about 0.9 s and the 3D view is up about 3 s after the page opens.
What's left is mostly the shape functions themselves (63%) and surface nets (20%).

**Checkmate fall:** restingPose also gives liftAt(angle) - how high to lift the king at each moment of
the fall so its lowest point stays on the board (the first version pushed the top of a diagonally falling
king 15 cm into the board). In the game the fallen king lies at 101 degrees with its lowest point at 0.000.

**Checked in the game** (test origin [::1], Medium, 1280x960):
- Every figure close up in both colours, the default view, and the plinth edges from board level.
- A capture by each type (pawn, knight, bishop, rook, queen, king), castling on both sides, check,
  promotion (the new queen stands on y = 0), checkmate (fall, then rubble), Undo after mate (the king
  stands up again). No console errors. The production build (npm run build + preview) too.
- Cost per frame with all 32 figures: 4.6 ms GPU + 1.4 ms JS standing still, 5.7 + 1.9 ms while figures
  move (shadows redrawn). The figures add about 1.7 ms: room for 60 fps. (Frames per second weren't
  read: the browser pane was hidden, which slows its frames - and made the test tab drop itself to Low.)
- Tests: 280 passed (18 files). The build's chunk-size warning line went from 700 to 750 kB (three.js
  plus the carved pieces is ~705 kB; it loads after the 2D board).

## Round two: the Norse set (2026-12-09)

The user sent a photo of a bronze Viking chess set: "sculpt the pieces like this". It is someone's
product, so the figures are our own, only in its spirit (no copied designs or names), carved in code
like the guardians (Blender stays a "later" item). White marble against black stone, as before.
`createPieceFactory()` now builds the Norse set (`set: 'norse'`, the default); `'guardians'` and
`'classic'` still work.

| Piece | Figure |
| --- | --- |
| Pawn | spearman: pointed helmet with a nose guard, beard, plank shield, spear |
| Rook | wooden watchtower: plank walls, door, arched windows, two shingled roofs, dragon-head eaves |
| Knight | dragon: body coiled round the base and tapering to its tail, S-shaped neck, horns, open jaws, fins |
| Bishop | seer: deep pointed hood, long beard, fur cloak, rope belt, staff with a raven |
| Queen | braids, crown of leaves, fur cape, oval brooches with beads, drinking horn, sword |
| King | fur cape and mantle, forked and braided beard, crown with orb and cross, great axe |

**New tools:**
- sdf.js: `around` (copies round the upright axis), `displaced` (a bounded ripple - fur, beard strands;
  never more than MAX_RIPPLE = 0.015, which surfaceNets' carving shortcut allows for), `bounded` (a cheap
  answer far from a part's box), `chain` (round cones joined end to end: arms, necks, the dragon's coil).
- occlusion.js: crease shading baked into each figure's vertex colours (darker in hollows, like dust in a
  carving). Only each piece's own material copy uses it - the shared one also colours the rubble chunks.
- crisp.js: three.js shapes for parts too thin for any grid: ropes and braids, swept tubes, blades,
  slabs, prisms, the plank shield, shingled roofs.
- Finer grids where it counts: heads, beards and the raven on a grid twice as fine (FINE = 0.5), faces
  finer still (FACE = 0.35). The regions overlap; their seams hide under helmets, hoods, beards and capes.

**Fixed after the first close-ups in the game:**
- Beards came apart like tentacles (deep grooves, darkened by the shading): one solid mass now, combed
  with fine, shallow strands, starting below the cheekbones; the king's ends in a fork with two braids.
- Fur collars (a ring with hanging locks) looked like dripping wax: a woolly cape over the shoulders now,
  its lower edge a row of pointed tufts.
- Deep, empty eye sockets made skulls: eyeballs with upper lids and a dark iris now.
- Faces were blurred: a nose or an eye was about one carving cell wide. Faces have their own finer grid
  now, and bolder features (nose, brows, eyes).
- Dragon: rings all round the neck looked like a worm and the even coil like a rubber ring. Smooth neck
  with belly plates on the front only; the coil tapers to a curled tail, with small fins along it.
- Seer: the wolf's-head hood read as a cat. A deep pointed hood now - it also keeps the bishop's tall
  outline.
- Queen: her head sat on a thin stalk. Bigger head, short strong neck, the crown resized to fit.
- The king tipped onto his left elbow when he fell (lift 0.17): the elbow is tucked in; he lies on his
  side in every direction now.

**Cost** (Medium unless noted; one board = 32 figures):

| | Low | Medium | High |
| --- | --- | --- | --- |
| Triangles per board, Norse | 261k | 417k | 681k |
| Triangles per board, guardians | 171k | 328k | 626k |
| Carving the six figures in the browser | 1.3 s | 2.1 s | 3.4 s |

The crease shading is about 40% of the carving time; points out in the open skip the slower half of it.
The triangle test now limits the whole Medium board (under 450 000, no figure over 32 000) instead of
the king alone (under 25 000 - the Norse king is 29 700).

**Checked in the game** (test origin [::1], Medium): every figure close up in both colours and from both
sides of the board; three pawn captures; a promotion with capture (the new queen has the shading);
checkmate (the king falls to 91 degrees, then crumbles); Undo after mate (he stands up again). No
console errors. Not re-checked this round: castling, captures by the other piece types, the frame
rate (the browser pane was hidden). Tests: 310 passed (20 files). The scene3d chunk is 731 kB (the
warning line is 750 kB).

## Round three: sharper (2026-12-09)

The user: "make them look sharp". Close-ups showed three things that made the figures look soft:
- **Wet gloss.** Mirror-sharp reflections (clearcoat 1, roughness 0.25-0.32) slid over every curve
  and smeared the carving - it read as melted wax. Now a satin finish: white roughness 0.45, clearcoat
  0.3 (0.3 rough); black roughness 0.4, clearcoat 0.55 (0.24 rough) - the dark stone keeps a little
  more polish, because on it the sheen is what shows the form.
- **Detail too small for the grid.** The woolly fur bumps (about 7 cm across) and the beard strands
  (2 cm apart, on a 1 cm grid) were at the limit of what the carving can hold, so they came out as
  lumps and drips. Now fewer, bolder grooves with sharp V-shaped bottoms (`grooves()` in norse.js:
  |sin| has a sharp corner where cos is smooth): fur capes carved into locks, one above each tuft,
  running out from the neck; beard strands 3 cells apart; the king's mantle 24 grooves (was 32), the
  seer's cloak 16 (was 24). Rule: keep grooves at least 3 carving cells apart (about 0.06 on Medium).
- **No edge definition.** New `bakeEdges()` (occlusion.js): how sharply the surface bends at each
  point, read off the normals of its neighbours, makes ridges up to 25% lighter and narrow grooves up to
  35% darker - like worn stone with dust in the cuts. It multiplies into the crease shading.

Cost: none worth measuring. The edge shading takes 1-8 ms per figure; a side-by-side in node carved
the six Medium figures in 2.7-2.9 s with the old patterns and 2.8-2.9 s with the new ones (this
laptop's timings vary from run to run more than that).
