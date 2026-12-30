import type { Lesson } from "@openflipbook/config";

/** A page that is painted already. It opens at once and costs nothing. */
export interface ExamplePage {
  id: string;
  question: string;
  title: string;
  lesson: Lesson;
}

/** Real pages of this app, made with the standard models. The files are in public/examples. */
export const EXAMPLES: readonly ExamplePage[] = [
  {
    id: "steam",
    question: "How does a steam engine work?",
    title: "How a Steam Engine Works",
    lesson: {
      text: "A fire boils water inside a closed boiler to create high-pressure steam. Expanding steam rushes into a cylinder and pushes a tight piston forward. A connecting rod turns that back-and-forth push into the spinning motion of a heavy wheel.",
      labels: ["Boiler", "Piston", "Connecting rod", "Flywheel", "Firebox"],
      style: "Technical pen and warm watercolor wash on thick cream paper, with clean cross-hatching, precise outlines, and subtle vintage engineering diagram textures.",
      drawing: `# Cutaway view of a stationary steam engine showing boiler, cylinder, and flywheel mechanism
# Firebox and boiler on the left
rect 100 520 280 200 #d97443 r10
# Coal fire beneath boiler
shape #e65100 130 700 170 610 210 680 250 590 290 690 330 620 350 700
shape #ffb300 160 700 190 640 230 690 270 630 310 700
# Boiler vessel
rect 80 260 320 260 #cfd8dc r30
# Boiling water in lower half of boiler
rect 90 380 300 130 #90caf9 r10
# Steam space above water
rect 90 270 300 100 #e1f5fe r10
# Steam delivery pipe from boiler top to cylinder inlet valve
curve #b0bec5 M 240 260 C 240 160 520 160 520 280
line 240 260 240 240 #78909c w16
line 240 240 520 240 #78909c w16
line 520 240 520 320 #78909c w16
# Steam cylinder
rect 500 320 280 180 #b0bec5 r8
# Expanding steam pushing inside cylinder
rect 510 330 110 160 #e1f5fe
# Piston inside cylinder
rect 620 330 40 160 #546e7a r4
# Piston rod extending through right cylinder wall
rect 660 395 180 30 #78909c
# Crosshead slider joint
circle 840 410 24 #37474f
# Connecting rod from crosshead to crank on flywheel
line 840 410 1120 490 #455a64 w22
# Flywheel hub and crank pin
circle 1120 490 18 #263238
# Large flywheel on right
circle 1180 410 220 #cfd8dc
circle 1180 410 170 #eceff1
circle 1180 410 50 #78909c
# Flywheel spokes
line 1180 190 1180 630 #90a4ae w12
line 960 410 1400 410 #90a4ae w12
line 1025 255 1335 565 #90a4ae w12
line 1025 565 1335 255 #90a4ae w12
# Arrows showing movement and push
arrow 540 410 610 410 #0288d1
arrow 850 360 930 360 #37474f
arrow 1260 210 1340 270 #263238
# Labels positioned in open areas
label 240 110 240 260 Boiler
label 240 810 240 680 Firebox
label 640 230 640 330 Piston
label 980 320 980 450 Connecting rod
label 1280 110 1280 200 Flywheel`,
    },
  },
  {
    id: "bees",
    question: "How do bees choose a new home?",
    title: "How Bees Choose a Home",
    lesson: {
      text: "Scout bees fly out to inspect hollow trees and open boxes. When a scout finds a good spot, she returns to the swarm and dances to show its direction and quality. More bees visit and vote until all agree on the best site.",
      labels: ["Scout bee", "Waggle dance", "Swarm cluster", "Hollow tree"],
      style: "Warm watercolor and fine ink linework on textured cream paper, with golden yellows, honey ambers, and soft leafy greens.",
    },
  },
  {
    id: "sleep",
    question: "What happens in the body when you fall asleep?",
    title: "How the Body Falls Asleep",
    lesson: {
      text: "As you drift off, your brain sends signals that relax your muscles and slow your breathing. Your heart beats more slowly, and your body temperature drops slightly. Electrical waves in your brain shift into slow, steady rhythms.",
      labels: ["Brain waves", "Slow heart", "Calm lungs", "Relaxed muscles", "Cooling body"],
      style: "Soft colored pencil and watercolor on creamy textured paper, with soothing deep blue, lavender, and warm amber tones and delicate outlines.",
    },
  },
  {
    id: "sky",
    question: "Why is the sky blue?",
    title: "Why the Sky Is Blue",
    lesson: {
      text: "Sunlight looks white, but it holds every color of light mixed together. When light hits the air, tiny gas particles scatter blue light in every direction more than other colors. Our eyes see this scattered blue light filling the sky.",
      labels: ["Scattered blue light", "Sunlight", "Air particles", "Straight red light"],
      style: "Luminous watercolor and crisp ink linework on creamy, textured cotton paper, using soft gradients of azure, golden yellow, and warm vermilion.",
    },
  },
  {
    id: "lock",
    question: "How does a canal lock lift a boat?",
    title: "Lifting Boats with Water",
    lesson: {
      text: "A canal lock is a water chamber with gates at both ends. When a boat enters from below, the gates close behind it. Opening valves lets water pour in from the higher canal, lifting the boat like a cork.",
      labels: ["Lock chamber", "Upper canal", "Lower canal", "Inflow valve", "Water gates"],
      style: "Technical watercolor and ink cross-section with clean pen outlines, washes of slate, river blue, and weathered stone on warm ivory paper.",
      drawing: `# Cutaway cross section of a canal lock lifting a barge with rising water
# Ground and rock bed
shape #d2c8ba 0 450 350 450 350 780 1250 780 1250 250 1600 250 1600 900 0 900
# Canal bed walls in chamber
rect 300 400 60 400 #a89f91
rect 1240 200 60 600 #a89f91
# Lower canal water
rect 0 450 350 200 #82b5c7
# Upper canal water
rect 1250 250 350 400 #82b5c7
# Rising water inside chamber
rect 350 480 900 300 #9ec9d8
# Inflow culvert pipe through upper gate wall
rect 1180 620 180 70 #555555
rect 1200 630 140 50 #82b5c7
# Valve gate open
rect 1260 560 20 60 #333333
# Water jetting into chamber from inflow valve
curve #82b5c7 M 1180 630 C 1100 630 1020 670 980 740 L 1180 740 Z
arrow 1230 655 1050 670 #1c526b
# Lower closed gate
rect 330 350 30 430 #523c28
# Upper closed gate
rect 1230 150 30 470 #523c28
# Boat floating inside chamber
shape #b34a3b 500 440 1000 440 960 520 540 520
# Cabin and mast on boat
rect 600 380 250 60 #e6d8c3
line 725 380 725 280 #333333
# Rising motion arrows under boat
arrow 650 640 650 540 #1c526b
arrow 850 640 850 540 #1c526b
# Labels
label 750 840 750 650 Lock chamber
label 1420 180 1420 300 Upper canal
label 180 380 180 500 Lower canal
label 1180 810 1200 660 Inflow valve
label 340 280 340 370 Water gates`,
    },
  },
  {
    id: "bank",
    question: "How does a bank create money?",
    title: "How Banks Create Money",
    lesson: {
      text: "Most money is created when a bank makes a loan. Instead of handing out saved cash, the bank types new numbers into the borrower's account. This new deposit becomes brand-new money that can be spent anywhere.",
      labels: ["New loan", "Digital deposit", "Bank computer", "Borrower"],
      style: "Linocut and watercolor on heavy textured paper. Crisp black linework with gentle washes of mint green, pale ochre, and warm slate gray.",
      drawing: `# Left: a person applying for a loan, Middle: the bank's digital ledger creating money, Right: newly credited account balance
# Bank building / vault structure in center
rect 550 200 500 550 r20 #e2e8f0
shape #cbd5e1 550 200 800 100 1050 200
rect 630 320 340 380 r12 #f8fafc
# Bank computer screen displaying the ledger entry
rect 660 360 280 200 r8 #0f172a
rect 680 390 150 20 #38bdf8
rect 680 430 240 16 #22c55e
rect 680 460 200 16 #22c55e
rect 680 500 180 24 #4ade80
# Borrower on the left holding an agreement document
circle 250 320 60 #fed7aa
shape #cbd5e1 180 480 320 480 340 700 160 700
rect 290 440 140 180 r6 #fef08a
line 310 480 400 480 #94a3b8 w4
line 310 520 400 520 #94a3b8 w4
line 310 560 380 560 #94a3b8 w4
# Loan approval flow to the bank ledger
arrow 440 500 620 500 #0284c7 w8
# Newly created digital deposit heading to borrower's card/account on the right
circle 1350 480 120 #dcfce7
rect 1260 420 180 120 r12 #16a34a
rect 1280 460 40 30 r4 #fef08a
line 1260 500 1440 500 #15803d w10
# Arrow showing money creation flowing out
arrow 980 460 1220 460 #16a34a w10
# Labels
label 400 370 430 460 New loan
label 800 780 800 700 Bank computer
label 1350 670 1350 545 Digital deposit
label 250 200 250 260 Borrower`,
    },
  },
];

/** The picture in the size of a page. */
export const examplePicture = (page: ExamplePage): string => `/examples/${page.id}.jpg`;

/** The same picture, small. */
export const exampleTile = (page: ExamplePage): string => `/examples/${page.id}-small.webp`;
