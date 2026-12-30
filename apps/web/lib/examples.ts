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
      text: "A fire boils water inside a closed boiler to create expanding steam. This high-pressure steam rushes into a cylinder and pushes a tight piston forward. A sliding rod then turns a heavy wheel, transforming heat into motion.",
      labels: ["Fire box", "Water boiler", "Expanding steam", "Piston", "Turning wheel"],
      style: "Technical watercolor and ink cross-section diagram, warm ochre and steel-blue tones, clean linework on cream paper.",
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
    id: "roman",
    question: "How did the Romans build aqueducts?",
    title: "How Roman Aqueducts Worked",
    lesson: {
      text: "Romans moved fresh water from distant mountain springs entirely by gravity. Underground channels and stone arch bridges sloped gently downward over miles. This continuous, slight incline kept water flowing steadily into city fountains and baths.",
      labels: ["Mountain spring", "Underground channel", "Stone arches", "Water trough", "City fountain"],
      style: "Detailed ink linework with warm watercolor washes on textured parchment paper, reminiscent of classical engineering sketches.",
    },
  },
  {
    id: "bank",
    question: "How does a bank create money?",
    title: "How Banks Create Money",
    lesson: {
      text: "When a bank approves a loan, it does not lend out cash from a vault. Instead, it types new numbers into the borrower's account. This digital balance becomes new money that gets spent in the economy.",
      labels: ["Bank vault", "Computer entry", "Borrower's account", "New digital money"],
      style: "Clean ink line art with soft watercolor washes in mint green, navy blue, and warm cream on textured paper.",
    },
  },
];

/** The picture in the size of a page. */
export const examplePicture = (page: ExamplePage): string => `/examples/${page.id}.jpg`;

/** The same picture, small. */
export const exampleTile = (page: ExamplePage): string => `/examples/${page.id}-small.webp`;
