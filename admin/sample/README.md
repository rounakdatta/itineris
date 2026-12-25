# The sample trip on the sign-in page

`trip.js` is an ordinary gallery: five stops, seven photos, a routed walk. The
page runs the real map, pins and story on it, so what a stranger tries there is
the thing itself.

`rome.json` is the ground under it: streets, water and parks of central Rome,
drawn by `src/lib/engines/drawn.js`. It is OpenStreetMap data (an Overpass
extract), simplified to about a metre and rounded to a 2 m grid, and the walk
was routed over the same data. © OpenStreetMap contributors, ODbL:
https://www.openstreetmap.org/copyright. The page says so in the map's corner.

The photographs are all CC0 (public domain), from Wikimedia Commons. Nobody has
to be credited, and these people should be:

| file | photograph | by |
|---|---|---|
| `colosseum` | [Rome colesium](https://commons.wikimedia.org/wiki/File:Rome_colesium_(Unsplash).jpg) | Jace Grandinetti |
| `colosseum-arch` | [Arch, Colosseum](https://commons.wikimedia.org/wiki/File:Arch_Colosseum_Rome_Italy.jpg) | Jebulon |
| `trevi` | [Trevi Fountain, 2023](https://commons.wikimedia.org/wiki/File:Trevi_Fountain,_Rome,_2023.jpg) | Julian Lupyan |
| `trevi-horse` | [Fountain Trevi, detail](https://commons.wikimedia.org/wiki/File:Fountain_Trevi_detail_Rome.jpg) | Jebulon |
| `pantheon` | [Rome, Roma, Italy](https://commons.wikimedia.org/wiki/File:Rome,_Roma,_Italy_(Unsplash).jpg) | Wynand van Poortvliet |
| `sant-agostino` | [Via di Sant'Agostino](https://commons.wikimedia.org/wiki/File:Via_di_Sant%27Agostino_(Rome).jpg) | Wilfredo Rodríguez |
| `ponte-umberto` | [Saint Peter's Basilica, Sant'Angelo bridge, by night](https://commons.wikimedia.org/wiki/File:Saint_Peter%27s_Basilica,_Sant%27Angelo_bridge,_by_night,_Rome,_Italy.jpg) | Jebulon |

Each comes in three sizes: `-240` for the pins, `-720` for the print on the map,
and the plain name (1400 px) for the story.
