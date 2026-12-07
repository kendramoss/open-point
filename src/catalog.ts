// Openings grouped by how hard they are to learn, with a rough Elo range
// (Chess.com rapid scale). The ranges are a guide, not a rule: any opening
// can be played at any level, but the lower tiers need less memorising and
// teach the basic ideas (centre, develop, castle).

export type Side = 'white' | 'black';

export interface Tier {
  id: string;
  label: string;
  elo: string;
  min: number;
  max: number;
  about: string;
}

export interface Opening {
  name: string;
  eco: string;
  side: Side;
  tier: string;
  moves: string; // SAN, space separated, no move numbers
  idea: string; // one plain sentence
}

export const TIERS: Tier[] = [
  {
    id: 'starter',
    label: 'Starter',
    elo: '0–600',
    min: 0,
    max: 600,
    about: 'Simple plans. Same ideas every game: centre pawn, knights and bishops out, castle.',
  },
  {
    id: 'beginner',
    label: 'Beginner',
    elo: '600–1000',
    min: 600,
    max: 1000,
    about: 'A few more moves to know, and the first real choices.',
  },
  {
    id: 'intermediate',
    label: 'Intermediate',
    elo: '1000–1500',
    min: 1000,
    max: 1500,
    about: 'Unbalanced positions. You need to know the plans, not only the moves.',
  },
  {
    id: 'advanced',
    label: 'Advanced',
    elo: '1500+',
    min: 1500,
    max: 9999,
    about: 'Lots of theory. One wrong move early can lose quickly.',
  },
];

export const OPENINGS: Opening[] = [
  // Starter
  {
    name: 'Italian Game',
    eco: 'C50',
    side: 'white',
    tier: 'starter',
    moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O',
    idea: 'Bishop on c4 looks at the weak f7 square. Develop fast and castle.',
  },
  {
    name: 'Four Knights Game',
    eco: 'C47',
    side: 'white',
    tier: 'starter',
    moves: 'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O',
    idea: 'All four knights come out first. Calm and safe for both sides.',
  },
  {
    name: 'London System',
    eco: 'D02',
    side: 'white',
    tier: 'starter',
    moves: 'd4 d5 Bf4 Nf6 e3 e6 Nf3 c5 c3 Nc6 Nbd2 Bd6 Bg3 O-O Bd3',
    idea: 'The same setup almost every game, whatever Black plays.',
  },
  {
    name: 'Scotch Game',
    eco: 'C45',
    side: 'white',
    tier: 'starter',
    moves: 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5',
    idea: 'Open the centre early with d4 and play with active pieces.',
  },
  {
    name: 'Open Game (answer 1.e4 with e5)',
    eco: 'C44',
    side: 'black',
    tier: 'starter',
    moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 O-O',
    idea: 'Copy White: take your share of the centre, develop, castle.',
  },
  {
    name: "Queen's Pawn Game (answer 1.d4 with d5)",
    eco: 'D02',
    side: 'black',
    tier: 'starter',
    moves: 'd4 d5 Nf3 Nf6 Bf4 e6 e3 Bd6 Bd3 O-O O-O c5',
    idea: 'Block the d-pawn, develop, castle, then push c5.',
  },

  // Beginner
  {
    name: "Queen's Gambit",
    eco: 'D06',
    side: 'white',
    tier: 'beginner',
    moves: 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3',
    idea: 'Offer the c-pawn to pull Black away from the centre.',
  },
  {
    name: 'Vienna Game',
    eco: 'C25',
    side: 'white',
    tier: 'beginner',
    moves: 'e4 e5 Nc3 Nf6 Bc4 Nc6 d3 Bc5 f4',
    idea: 'Knight to c3 first, then attack with f4 later.',
  },
  {
    name: 'Ruy Lopez',
    eco: 'C60',
    side: 'white',
    tier: 'beginner',
    moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O',
    idea: 'Put pressure on the knight that defends e5, then build a big centre.',
  },
  {
    name: 'Two Knights Defense',
    eco: 'C55',
    side: 'black',
    tier: 'beginner',
    moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O',
    idea: 'Hit e4 at once instead of copying the bishop move.',
  },
  {
    name: 'Caro-Kann Defense',
    eco: 'B12',
    side: 'black',
    tier: 'beginner',
    moves: 'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 Nd7 O-O Ne7',
    idea: 'Solid pawns. Get the light bishop out before playing e6.',
  },
  {
    name: 'Scandinavian Defense',
    eco: 'B01',
    side: 'black',
    tier: 'beginner',
    moves: 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5',
    idea: 'Challenge e4 on move one. The queen comes out early but goes to a safe square.',
  },
  {
    name: "Queen's Gambit Declined",
    eco: 'D37',
    side: 'black',
    tier: 'beginner',
    moves: 'd4 d5 c4 e6 Nc3 Nf6 Nf3 Be7 Bf4 O-O e3 c5',
    idea: 'Keep the d5 pawn with e6 and stay solid.',
  },

  // Intermediate
  {
    name: 'Sicilian Defense (Open)',
    eco: 'B50',
    side: 'black',
    tier: 'intermediate',
    moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6',
    idea: 'Trade a side pawn for a centre pawn and fight for a win.',
  },
  {
    name: 'Alapin Sicilian',
    eco: 'B22',
    side: 'white',
    tier: 'intermediate',
    moves: 'e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 cxd4',
    idea: 'Prepare d4 with c3 so you get two centre pawns.',
  },
  {
    name: 'French Defense',
    eco: 'C11',
    side: 'black',
    tier: 'intermediate',
    moves: 'e4 e6 d4 d5 Nc3 Nf6 e5 Nfd7 f4 c5 Nf3 Nc6',
    idea: 'Let White take space, then attack the pawn chain from the side.',
  },
  {
    name: 'Slav Defense',
    eco: 'D10',
    side: 'black',
    tier: 'intermediate',
    moves: 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5',
    idea: 'Defend d5 with c6 so the light bishop is still free.',
  },
  {
    name: 'English Opening',
    eco: 'A20',
    side: 'white',
    tier: 'intermediate',
    moves: 'c4 e5 Nc3 Nf6 g3 d5 cxd5 Nxd5 Bg2',
    idea: 'Control d5 from the side and play with the long-diagonal bishop.',
  },
  {
    name: "King's Indian Attack",
    eco: 'A07',
    side: 'white',
    tier: 'intermediate',
    moves: 'Nf3 d5 g3 Nf6 Bg2 e6 O-O Be7 d3 O-O Nbd2 c5 e4',
    idea: 'One setup against everything, then attack on the king side.',
  },
  {
    name: 'Evans Gambit',
    eco: 'C51',
    side: 'white',
    tier: 'intermediate',
    moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4',
    idea: 'Give a pawn to gain time and build a strong centre.',
  },

  // Advanced
  {
    name: 'Sicilian Najdorf',
    eco: 'B90',
    side: 'black',
    tier: 'advanced',
    moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6',
    idea: 'A small pawn move with big ideas. Huge amount of theory.',
  },
  {
    name: "King's Indian Defense",
    eco: 'E92',
    side: 'black',
    tier: 'advanced',
    moves: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5',
    idea: 'Let White build a big centre, then attack it and the king.',
  },
  {
    name: 'Nimzo-Indian Defense',
    eco: 'E20',
    side: 'black',
    tier: 'advanced',
    moves: 'd4 Nf6 c4 e6 Nc3 Bb4',
    idea: 'Pin the knight to stop e4, and maybe damage White\'s pawns.',
  },
  {
    name: 'Grünfeld Defense',
    eco: 'D85',
    side: 'black',
    tier: 'advanced',
    moves: 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7',
    idea: 'Give White the centre, then hit it with pieces.',
  },
  {
    name: 'Catalan Opening',
    eco: 'E01',
    side: 'white',
    tier: 'advanced',
    moves: 'd4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O',
    idea: 'Queen\'s Gambit ideas with a bishop on the long diagonal.',
  },
  {
    name: 'Dutch Defense',
    eco: 'A80',
    side: 'black',
    tier: 'advanced',
    moves: 'd4 f5 g3 Nf6 Bg2 e6 Nf3 Be7 O-O O-O',
    idea: 'Fight for e4 with the f-pawn. Sharp, and the king can get weak.',
  },
];

/** The tier whose Elo range contains this rating. */
export function tierFor(rating: number): Tier {
  return TIERS.find((t) => rating >= t.min && rating < t.max) ?? TIERS[0];
}
