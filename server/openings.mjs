const LIST = `
King's Pawn Game | King's Pawn Opening, Open Games = e4
Queen's Pawn Game | Queen's Pawn Opening, Closed Games = d4
English Opening = c4
Reti Opening | Zukertort Opening, Flank Opening = Nf3
Nimzo-Larsen Attack | Larsen Opening = b3
Polish Opening | Sokolsky, Orangutan = b4
Bird Opening = f4
Van Geet Opening | Dunst Opening = Nc3
Grob Opening = g4
King's Fianchetto Opening | Hungarian Opening, Benko Opening = g3
Sicilian Defense = e4 c5
Sicilian Defense: Open = e4 c5 Nf3 d6 d4 cxd4 Nxd4
Sicilian Defense: Open = e4 c5 Nf3 Nc6 d4 cxd4 Nxd4
Sicilian Defense: Open = e4 c5 Nf3 e6 d4 cxd4 Nxd4
Sicilian Defense: Najdorf Variation = e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6
Sicilian Defense: Najdorf Variation, English Attack = e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3
Sicilian Defense: Najdorf Variation, Opocensky Variation = e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2
Sicilian Defense: Najdorf Variation, Lipnitsky Attack | Fischer-Sozin = e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bc4
Sicilian Defense: Najdorf Variation, Adams Attack = e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 h3
Sicilian Defense: Najdorf Variation, Poisoned Pawn = e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Qb6
Sicilian Defense: Dragon Variation = e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6
Sicilian Defense: Dragon Variation, Yugoslav Attack = e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3
Sicilian Defense: Accelerated Dragon = e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6
Sicilian Defense: Accelerated Dragon, Maroczy Bind = e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 c4
Sicilian Defense: Hyperaccelerated Dragon = e4 c5 Nf3 g6
Sicilian Defense: Classical Variation = e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6
Sicilian Defense: Richter-Rauzer Variation = e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Bg5
Sicilian Defense: Scheveningen Variation = e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6
Sicilian Defense: Scheveningen Variation, Keres Attack = e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6 g4
Sicilian Defense: Lasker-Pelikan Variation, Sveshnikov Variation = e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5
Sicilian Defense: Kalashnikov Variation = e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 e5
Sicilian Defense: Kan Variation | Paulsen = e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6
Sicilian Defense: Taimanov Variation = e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6
Sicilian Defense: Four Knights Variation = e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6
Sicilian Defense: Rossolimo Variation | Nyezhmetdinov-Rossolimo Attack, Anti-Sicilian = e4 c5 Nf3 Nc6 Bb5
Sicilian Defense: Moscow Variation | Anti-Sicilian = e4 c5 Nf3 d6 Bb5+
Sicilian Defense: Alapin Variation | c3 Sicilian, Anti-Sicilian = e4 c5 c3
Sicilian Defense: Closed | Anti-Sicilian = e4 c5 Nc3
Sicilian Defense: Grand Prix Attack | Anti-Sicilian = e4 c5 f4
Sicilian Defense: Grand Prix Attack | Anti-Sicilian = e4 c5 Nc3 Nc6 f4
Sicilian Defense: Smith-Morra Gambit | Anti-Sicilian = e4 c5 d4 cxd4 c3
Sicilian Defense: Wing Gambit = e4 c5 b4
Sicilian Defense: Bowdler Attack = e4 c5 Bc4
Sicilian Defense: O'Kelly Variation = e4 c5 Nf3 a6
Sicilian Defense: Nimzowitsch Variation = e4 c5 Nf3 Nf6
`;

export const OPENINGS = LIST.trim().split('\n').map((line) => {
  const [names, moves] = line.split(' = ');
  const [name, also = ''] = names.split(' | ');
  return { name, also, moves: moves.split(' ') };
});
