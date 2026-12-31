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
      text: "A fire boils water into steam, which builds up strong pressure. A slide valve lets the steam push a piston from one side, then the other. A rod and crank turn this back-and-forth motion into spinning.",
      labels: ["Piston", "Slide valve", "Boiler", "Crank", "Flywheel", "Firebox"],
      style: "Fine ink line with warm watercolor washes, brick red, brass, iron blue and soft grey, on cream textured paper.",
      scene: "A wide side view of an old stationary steam engine, large and clear, the near walls cut away. Far left: the Firebox, a brick chamber with glowing orange coals, under and joined to the Boiler, a big riveted iron drum half full of blue water, bubbles rising, pale steam above, a chimney behind. One pipe carries steam from the boiler's top to a small iron chest sitting on a horizontal cylinder in the middle. Inside the chest, the brass Slide valve, an upside-down cup, sits shifted right, uncovering the left port; its hollow joins the right port to a middle exhaust port. The Piston, a thick steel disc, is near the cylinder's left end, dense steam behind it on the left, faint steam leaving from the right. Its rod exits rightward through the end cap to a sliding block, then a connecting rod to the Crank on an axle. The huge spoked iron Flywheel stands on that axle, far right. A thin rod links an off-center disc on the axle to the slide valve.",
      spots: [
        { label: "Piston", word: [0.5875, 0.4234, 0.6677, 0.4794], thing: [0.39, 0.484, 0.445, 0.684], point: [0.417, 0.584] },
        { label: "Slide valve", word: [0.3884, 0.2095, 0.5233, 0.2655], thing: [0.46, 0.342, 0.547, 0.409], point: [0.503, 0.375] },
        { label: "Boiler", word: [0.2517, 0.1706, 0.332, 0.2266], thing: [0.0, 0.065, 0.312, 0.622], point: [0.16, 0.39] },
        { label: "Crank", word: [0.744, 0.4623, 0.8133, 0.5183], thing: [0.856, 0.454, 0.948, 0.619], point: [0.902, 0.537] },
        { label: "Flywheel", word: [0.5735, 0.2873, 0.6755, 0.3433], thing: [0.674, 0.093, 1.0, 0.762], point: [0.853, 0.357] },
        { label: "Firebox", word: [0.1029, 0.8707, 0.194, 0.9267], thing: [0.0, 0.516, 0.23, 0.948], point: [0.117, 0.733] },
      ],
    },
  },
  {
    id: "bees",
    question: "How do bees choose a new home?",
    title: "How Bees Choose a Home",
    lesson: {
      text: "When a swarm needs a home, scout bees search for hollows. Each reports a find by doing a waggle dance, longer and livelier for better places. Once enough scouts gather at one site, the swarm prepares to move there.",
      labels: ["Waggle dance", "Scout bees", "Swarm", "Roomy hollow", "Small hollow"],
      style: "Fine ink line and soft watercolor, warm honey yellows, leaf greens and bark browns, on cream textured paper, like a hand-drawn natural history book.",
      scene: "A wide spring woodland scene seen from the side, with three parts set apart by plain cream paper. In the middle, the swarm: a large, beard-shaped cluster of thousands of golden-brown honeybees hanging from a leafy branch. Above it, a separate large close view of the waggle dance: one bee on the backs of her sisters, abdomen blurred from shaking, with a soft golden trail shaped as a figure eight, straight through the middle and looping back on each side, while a few bees follow her closely. On the right, the roomy hollow: a thick brown oak trunk cut open to show a tall, dry, spacious cavity with a small entrance hole near its bottom; many scout bees crowd at the entrance and walk the inner walls. On the left, the small hollow: a thin broken stump cut open to show a cramped, damp cavity with a wide ragged opening, visited by only two bees. A few scout bees fly between the swarm and both hollows, more of them toward the right.",
      spots: [
        { label: "Waggle dance", word: [0.4334, 0.015, 0.5791, 0.071], thing: [0.207, 0.0, 0.748, 0.351], point: [0.475, 0.141] },
        { label: "Scout bees", word: [0.4828, 0.7151, 0.6067, 0.7711], thing: [0.481, 0.518, 0.759, 0.774], point: [0.613, 0.596] },
        { label: "Swarm", word: [0.2275, 0.5984, 0.2968, 0.6544], thing: [0.298, 0.387, 0.472, 0.814], point: [0.38, 0.566] },
        { label: "Roomy hollow", word: [0.782, 0.5012, 0.9277, 0.5572], thing: [0.77, 0.08, 0.963, 0.755], point: [0.874, 0.431] },
        { label: "Small hollow", word: [0.0972, 0.6762, 0.2429, 0.7322], thing: [0.048, 0.511, 0.137, 0.706], point: [0.093, 0.608] },
      ],
    },
  },
  {
    id: "sleep",
    question: "What happens in the body when you fall asleep?",
    title: "Falling Asleep",
    lesson: {
      text: "As you fall asleep, a small area deep in your brain quiets the parts that keep you awake. Your breathing and heartbeat slow, your muscles relax, and your body cools slightly, partly by releasing warmth through your hands and feet.",
      labels: ["Sleep center", "Brain", "Heart", "Lungs", "Muscles", "Feet"],
      style: "Soft gouache with fine brown ink lines, deep night blues, warm coral and cream, on textured ivory paper, like a fine hand-painted science book.",
      scene: "A wide painting of an invented adult just fallen asleep, lying on their back across the whole sheet, seen from the side, head at left on a sunken pillow, eyes closed, in a dim blue bedroom. The head is cut cleanly down the middle: the folded pink-grey Brain fills the skull. Low in its middle, behind the eyes and above the brainstem, the Sleep center is one small almond-sized spot, glowing softly amber. The chest is cut open: spongy rose-colored Lungs inside the ribs, and the fist-sized red Heart nestled in front between them, joined by its large vessels. The near arm rests bare and slack on the blanket, fingers loosely curled, with a neat cut window in the upper arm showing smooth, soft red Muscles. At far right, both bare Feet stick out from the blanket, rosy, with a faint warm haze rising from them. Background pale and quiet: a window with a crescent moon.",
      spots: [
        { label: "Sleep center", word: [0.0225, 0.6373, 0.1682, 0.6933], thing: [0.121, 0.375, 0.148, 0.417], point: [0.134, 0.396] },
        { label: "Brain", word: [0.0372, 0.5595, 0.1065, 0.6155], thing: [0.034, 0.255, 0.184, 0.547], point: [0.124, 0.314] },
        { label: "Heart", word: [0.445, 0.8123, 0.5143, 0.8683], thing: [0.399, 0.454, 0.507, 0.742], point: [0.46, 0.617] },
        { label: "Lungs", word: [0.2003, 0.5012, 0.2696, 0.5572], thing: [0.319, 0.494, 0.564, 0.747], point: [0.368, 0.638] },
        { label: "Muscles", word: [0.1957, 0.6373, 0.2869, 0.6933], thing: [0.215, 0.697, 0.381, 0.882], point: [0.29, 0.791] },
        { label: "Feet", word: [0.8491, 0.4428, 0.9075, 0.4988], thing: [0.866, 0.353, 0.986, 0.563], point: [0.946, 0.463] },
      ],
    },
  },
  {
    id: "sky",
    question: "Why is the sky blue?",
    title: "Why the Sky Is Blue",
    lesson: {
      text: "Sunlight looks white but holds many colors. As it passes through the air, tiny molecules (bits of gas) scatter blue light much more than red. This scattered blue reaches your eyes from all across the sky.",
      labels: ["Air molecules", "Blue sky", "Sunset", "Sunlight", "Sun"],
      style: "Hand-painted gouache and watercolor with fine brown ink lines, deep blues and warm golds, on cream cotton paper.",
      scene: "A wide painting seen from the side: the upper left part of the round Earth, cut cleanly, with green hills on brown rock and a clear shell of air above. The Sun, a white-gold disk, sits at the far left. Sunlight travels from it as two straight, level, pale golden beams. The lower beam enters the air on the Earth's left slope, crosses only a short stretch, and reaches a small standing child; around this child the air glows rich Blue sky, with soft blue light spreading from the beam down to the child's eyes. The upper beam skims a very long way through the air to the rounded top at right, gradually turning orange-red, shedding soft blue along its way, and reaching a second child under a warm Sunset. Apart, at upper right on plain cream paper, a large close view of Air molecules: a few widely spaced pairs of small grey-blue balls, golden light passing through, soft blue ripples spreading from them in all directions.",
      spots: [
        { label: "Air molecules", word: [0.5015, 0.2678, 0.6582, 0.3238], thing: [0.422, 0.0, 0.987, 0.342], point: [0.745, 0.183] },
        { label: "Blue sky", word: [0.3507, 0.3067, 0.4528, 0.3627], thing: [0.0, 0.353, 1.0, 0.808], point: [0.335, 0.566] },
        { label: "Sunset", word: [0.9098, 0.3261, 0.99, 0.3821], thing: [0.623, 0.398, 1.0, 0.584], point: [0.848, 0.489] },
        { label: "Sunlight", word: [0.6783, 0.2678, 0.7803, 0.3238], thing: [0.041, 0.487, 0.896, 0.514], point: [0.393, 0.498] },
        { label: "Sun", word: [0.0796, 0.365, 0.1271, 0.421], thing: [0.0, 0.265, 0.143, 0.724], point: [0.013, 0.504] },
      ],
    },
  },
  {
    id: "lock",
    question: "How does a canal lock lift a boat?",
    title: "How a Canal Lock Lifts Boats",
    lesson: {
      text: "The boat enters the low lock chamber, and the lower gates shut behind it. Raising a paddle, a small sliding shutter, lets water flow in from the higher canal. The boat floats up until the levels match and the upper gates can open.",
      labels: ["Paddle", "Upper gates", "Lower gates", "Narrowboat", "Lock chamber", "Balance beam"],
      style: "Fine ink line with soft watercolor; brick red, moss green, slate blue and oak brown on warm cream textured paper.",
      scene: "A wide side view of a canal lock, the near wall cut away, showing a boat halfway through rising. Higher canal on the left, lower canal on the right. Lock chamber: a long, deep brick box in the middle, its water level halfway between the two canals. Narrowboat: long, low, painted green and red, floating level in the chamber, clear of both gates. Upper gates: shut dark oak doors at the left, shorter, standing on a high stone step, meeting in a shallow V that points toward the higher water. Lower gates: shut tall oak doors at the right, reaching the chamber floor, their V also pointing left. Paddle: inside the cut stone step, a short water tunnel runs from the higher canal's bed down into the chamber; its small iron shutter is raised, on a rod leading up to a toothed winding gear on the bank. Blue water swirls through the tunnel into the chamber. Balance beam: thick white-tipped timber arms reaching from each gate top over the grassy far bank. Soft pale countryside behind.",
      spots: [
        { label: "Paddle", word: [0.0369, 0.4623, 0.1171, 0.5183], thing: [0.088, 0.224, 0.163, 0.646], point: [0.134, 0.566] },
        { label: "Upper gates", word: [0.3758, 0.2484, 0.5106, 0.3044], thing: [0.192, 0.221, 0.335, 0.428], point: [0.268, 0.345] },
        { label: "Lower gates", word: [0.8552, 0.579, 0.99, 0.635], thing: [0.737, 0.227, 0.893, 0.81], point: [0.843, 0.521] },
        { label: "Narrowboat", word: [0.4828, 0.4039, 0.6067, 0.4599], thing: [0.276, 0.426, 0.755, 0.617], point: [0.532, 0.542] },
        { label: "Lock chamber", word: [0.4707, 0.8707, 0.6165, 0.9267], thing: [0.178, 0.353, 0.813, 0.929], point: [0.497, 0.672] },
        { label: "Balance beam", word: [0.0225, 0.1122, 0.1682, 0.1682], thing: [0.049, 0.172, 0.252, 0.344], point: [0.137, 0.222] },
      ],
    },
  },
  {
    id: "bank",
    question: "How does a bank create money?",
    title: "How Banks Create Money",
    lesson: {
      text: "When a bank makes a loan, it types or writes the amount into the borrower's account. That new balance is money the borrower can spend, not taken from other savers. Repaying the loan makes that money disappear again.",
      labels: ["Account book", "Loan agreement", "Borrower", "Vault", "Banker", "New house"],
      style: "Fine brown ink line with soft watercolor, warm ochres, deep green and muted blue, on cream textured paper, like a hand-illustrated storybook.",
      scene: "A wide watercolor painting of three moments, left to right, separated by plain cream paper. The bank is seen from the front, its front wall cut away. Left: the Borrower, a young woman in a blue coat, slides the Loan agreement, a cream sheet with a red wax seal and faint wavy pen strokes, across a wooden counter. Middle, largest: the Banker, an older man in a green waistcoat, dips a pen and draws one fresh stroke in the Account book, a huge open leather-bound ledger tilted toward the viewer, its pages ruled with faint unreadable squiggles. Only the new stroke glows soft gold. Behind him the Vault, a round iron door, is firmly shut, and no coins or banknotes move anywhere. Right: the New house, red brick with a slate roof and green door, where the same woman in her blue coat happily receives an iron key from a builder in a leather apron.",
      spots: [
        { label: "Account book", word: [0.5579, 0.7151, 0.7036, 0.7711], thing: [0.344, 0.647, 0.772, 0.968], point: [0.529, 0.791] },
        { label: "Loan agreement", word: [0.2161, 0.5401, 0.3837, 0.5961], thing: [0.11, 0.556, 0.239, 0.703], point: [0.169, 0.629] },
        { label: "Borrower", word: [0.01, 0.929, 0.1121, 0.985], thing: [0.0, 0.218, 0.155, 0.608], point: [0.072, 0.437] },
        { label: "Vault", word: [0.2411, 0.015, 0.3104, 0.071], thing: [0.274, 0.012, 0.545, 0.461], point: [0.401, 0.242] },
        { label: "Banker", word: [0.3592, 0.4623, 0.4394, 0.5183], thing: [0.303, 0.149, 0.693, 0.715], point: [0.524, 0.479] },
        { label: "New house", word: [0.67, 0.015, 0.783, 0.071], thing: [0.686, 0.02, 0.999, 0.683], point: [0.831, 0.33] },
      ],
    },
  },
];

/** The picture in the size of a page. */
export const examplePicture = (page: ExamplePage): string => `/examples/${page.id}.jpg`;

/** The same picture, small. */
export const exampleTile = (page: ExamplePage): string => `/examples/${page.id}-small.webp`;
