export interface SketchWordEntry {
  word: string;
  tier: 'easy' | 'medium' | 'hard';
}

const EASY_WORDS = [
  'apple', 'banana', 'cherry', 'grapes', 'orange', 'lemon', 'carrot', 'pizza',
  'burger', 'donut', 'cookie', 'cake', 'ice cream', 'popcorn', 'cheese', 'bread',
  'house', 'castle', 'tent', 'igloo', 'bridge', 'tower', 'school', 'barn',
  'car', 'bus', 'train', 'truck', 'bicycle', 'boat', 'ship', 'airplane',
  'rocket', 'submarine', 'tractor', 'scooter', 'sun', 'moon', 'star', 'cloud',
  'rainbow', 'rain', 'snow', 'lightning', 'tornado', 'mountain', 'volcano', 'island',
  'tree', 'flower', 'cactus', 'mushroom', 'leaf', 'grass', 'forest', 'river',
  'cat', 'dog', 'fish', 'bird', 'duck', 'frog', 'cow', 'pig',
  'horse', 'sheep', 'chicken', 'rabbit', 'mouse', 'bear', 'lion', 'tiger',
  'elephant', 'giraffe', 'monkey', 'penguin', 'whale', 'shark', 'octopus', 'crab',
  'turtle', 'snake', 'spider', 'butterfly', 'bee', 'snail', 'owl', 'bat',
  'hat', 'shoe', 'sock', 'shirt', 'glasses', 'crown', 'ring', 'watch',
  'bed', 'chair', 'table', 'lamp', 'clock', 'key', 'door', 'window',
  'book', 'pencil', 'scissors', 'brush', 'camera', 'phone', 'laptop', 'tv',
  'guitar', 'drum', 'piano', 'bell', 'ball', 'kite', 'balloon', 'gift',
  'candle', 'fire', 'heart', 'smile', 'ghost', 'robot', 'alien', 'snowman',
];

const MEDIUM_WORDS = [
  'lighthouse', 'windmill', 'waterfall', 'campfire', 'skyscraper', 'pyramid', 'bridge', 'fountain',
  'helicopter', 'spaceship', 'sailboat', 'skateboard', 'rollercoaster', 'parachute', 'anchor', 'compass',
  'telescope', 'microscope', 'magnifying glass', 'hourglass', 'thermometer', 'stethoscope', 'flashlight', 'lantern',
  'backpack', 'suitcase', 'umbrella', 'binoculars', 'headphones', 'microphone', 'keyboard', 'joystick',
  'violin', 'trumpet', 'saxophone', 'accordion', 'tambourine', 'trophy', 'medal', 'scoreboard',
  'basketball', 'football', 'tennis', 'bowling', 'archery', 'boxing', 'surfing', 'skiing',
  'swimming', 'fishing', 'camping', 'gardening', 'painting', 'cooking', 'dancing', 'juggling',
  'pancake', 'waffle', 'spaghetti', 'sandwich', 'hotdog', 'taco', 'sushi', 'pretzel',
  'pineapple', 'watermelon', 'strawberry', 'avocado', 'broccoli', 'pumpkin', 'coconut', 'corn',
  'dolphin', 'jellyfish', 'seahorse', 'starfish', 'flamingo', 'peacock', 'kangaroo', 'koala',
  'panda', 'zebra', 'crocodile', 'dinosaur', 'dragon', 'unicorn', 'mermaid', 'wizard',
  'pirate', 'astronaut', 'firefighter', 'detective', 'chef', 'knight', 'ninja', 'cowboy',
  'treasure', 'diamond', 'magnet', 'battery', 'lightbulb', 'satellite', 'windmill', 'carousel',
];

const HARD_WORDS = [
  'constellation', 'eclipse', 'aurora', 'avalanche', 'earthquake', 'tsunami', 'hurricane', 'mirage',
  'blueprint', 'pendulum', 'periscope', 'typewriter', 'gramophone', 'kaleidoscope', 'metronome', 'catapult',
  'submarine', 'observatory', 'greenhouse', 'escalator', 'drawbridge', 'ferris wheel', 'zip line', 'hammock',
  'chameleon', 'platypus', 'porcupine', 'armadillo', 'hedgehog', 'scorpion', 'pelican', 'woodpecker',
  'croissant', 'lasagna', 'milkshake', 'espresso', 'cinnamon', 'artichoke', 'asparagus', 'pomegranate',
  'gravity', 'reflection', 'shadow', 'echo', 'symmetry', 'labyrinth', 'origami', 'silhouette',
  'acrobat', 'magician', 'sculptor', 'archaeologist', 'beekeeper', 'violinist', 'lifeguard', 'referee',
  'boomerang', 'trampoline', 'unicycle', 'wheelbarrow', 'lawnmower', 'chainsaw', 'jackhammer', 'chandelier',
  'sphinx', 'colosseum', 'windmill', 'iceberg', 'glacier', 'canyon', 'oasis', 'geyser',
];

const seen = new Set<string>();
export const SKETCH_WORDS: SketchWordEntry[] = [];

for (const w of EASY_WORDS) {
  if (!seen.has(w)) {
    seen.add(w);
    SKETCH_WORDS.push({ word: w, tier: 'easy' });
  }
}
for (const w of MEDIUM_WORDS) {
  if (!seen.has(w)) {
    seen.add(w);
    SKETCH_WORDS.push({ word: w, tier: 'medium' });
  }
}
for (const w of HARD_WORDS) {
  if (!seen.has(w)) {
    seen.add(w);
    SKETCH_WORDS.push({ word: w, tier: 'hard' });
  }
}
