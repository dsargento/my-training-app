# Sport Quest

Suivi ludique de ton programme de powerlifting, alimenté par ton tableur.

## Installation

Node ≥ 22.9.

```bash
git clone <url-du-dépôt> sport-quest
cd sport-quest
npm ci --omit=dev
cp .env.example .env
npm start
```

## Tests

```bash
npm test
```

## Format du tableur

Exemple : [`example/programme.xlsx`](example/programme.xlsx).

Onglet de maxes de référence (facultatif, base des charges en %) :

| Lift     | Max |
|----------|-----|
| Squat    | 100 |
| Bench    | 80  |
| Deadlift | 120 |

Un onglet par bloc, un groupe de colonnes par semaine :

|           | Week 1 |      |           |            |      | Week 2 |      |           |      |      |
|-----------|--------|------|-----------|------------|------|--------|------|-----------|------|------|
| Day 1     |        |      |           |            |      |        |      |           |      |      |
| Exercise  | Sets   | Reps | Intensity | Load       | Rest | Sets   | Reps | Intensity | Load | Rest |
| Exo 1     | 3      | 5    | RPE 7     | 100        | 180  | 3      | 5    | RPE 8     |      | 180  |
| Exo 2     | 3      | 8    | 6/7/8     | 60/62.5/65 | 120  | 3      | 8    | 7/8/8.5   |      | 120  |
| Exo 3     | 4      | 6    | 70%       | 80         | 120  | 4      | 6    | 75%       |      | 120  |
| Day 2     |        |      |           |            |      |        |      |           |      |      |
| Exercise  | Sets   | …    |           |            |      |        |      |           |      |      |

## Comment ça marche

- **Source** : `SHEET_SOURCE` = chemin d'un `.xlsx` ou lien Google Sheets (partagé « Toute personne disposant du lien »).
- **Règle** : un exercice est fait dès que sa case **Load** est remplie (`120/130/135` = une charge par série) ; `x` ou `skip` le marque comme sauté. La dernière séance commencée ne compte qu'une fois toutes ses cases **Load** remplies : on peut la noter au fur et à mesure sans qu'une synchro la clôture en cours de route. Dès que la séance suivante est commencée, elle compte telle quelle, incomplète ou sautée.
- **Table de charges** : pour chaque exercice, le 1RM est estimé à partir de sa séance la plus récente (charge notée + RPE prévu), puis croisé reps (1-12) × RPE (5-10). Les charges suggérées de la prochaine séance viennent de la même table ; en pourcentage (`70%`, `65/70/75%`), c'est ce pourcentage du max de référence du mouvement (onglet de maxes), variantes comprises (pause bench → bench). Sans max de référence : le 1RM estimé du mouvement de compétition, ou de l'exercice s'il n'est rattaché à aucun des trois (`-5% Load Drop` est ignoré).
- **Dates** : le tableur n'en contient pas, une séance est datée du jour où l'appli la voit faite pour la première fois (`data/state.json`).
- **Séances ratées** : le programme en cours prévoit autant de séances par semaine que de jours (`Day N`). Une semaine terminée avec moins de séances, comptées à la date de la synchro qui les a vues (d'où `AUTO_SYNC_MINUTES`), remet l'enchaînement à zéro. La semaine de début du programme et la semaine en cours ne sont pas jugées.
- **Corps** (`src/body.js`) : chaque série rapporte de l'XP aux zones travaillées selon leur rôle (10 pour un moteur du mouvement, 5 pour une zone secondaire, rien pour une zone qui ne fait que stabiliser), affichées sur un mannequin de face et de dos. Ces niveaux ne baissent jamais ; un halo marque les zones travaillées ces trois dernières semaines. Les zones viennent de l'IA, ou à défaut du mouvement et du nom de l'exercice.
- **Force** (`src/strength.js`) : chaque exercice chargé est ramené à un total équivalent sur squat, bench et deadlift (mouvement de référence et ratio donnés par l'IA), puis noté sur le programme en cours (meilleur 1RM estimé, ou charge réussie en compète pendant le programme ; pour squat, bench et deadlift, le max de référence du tableur sert de départ jusqu'à la première perf mesurée) avec la formule Dots selon le poids de corps et le sexe (`BODYWEIGHT`, `SEX`, ou la dernière compète). Paliers maison, de Novice (200) à Élite (450), un niveau atteignable après une vie d'entraînement rigoureux. Sur le mannequin, la couleur d'une zone montre sa force, le halo sa fréquence d'entraînement.
- **Notifications** (`NTFY_URL`, facultatif) : via [ntfy](https://ntfy.sh), un message après une synchro qui apporte un record, un niveau ou un succès, et un rappel le jour où il reste autant de séances à faire que de jours dans la semaine.
- **Changer de programme** : modifie `SHEET_SOURCE` et `PROGRAM_NAME` dans `.env`. L'ancien programme est archivé automatiquement (séances commencées) : XP, niveau, journal et records continuent, la carte et les succès de blocs repartent sur le nouveau. Revenir à une ancienne source la reprend où elle en était.
- **Anciens programmes** : liste-les dans `data/programs.json` (chaque tableur partagé par lien) :
  ```json
  [{ "name": "Prépa compète de printemps", "source": "<lien Google Sheets>", "end": "2026-09-26" }]
  ```
  `start` ou `end` (ex. le jour de compète) sert à dater les séances, étalées sur chaque semaine. Chaque programme est importé une fois (réimporté si sa ligne change, retiré si elle disparaît).
- **Records** : comparés au programme en cours (la référence repart à chaque programme) ; ceux qui battent aussi tout l'historique sont marqués « record absolu ». Les records de tous les temps sont repliés en bas de la salle des trophées. Une charge notée « fail » ou « raté » ne compte pas.
- **IA (Claude, facultative)** : classe les noms d'exercices (variantes, mouvement de compétition) et rédige le bilan du coach. Sans clé, les exercices sont classés par mots-clés et le coach (`src/coach.js`) rédige son bilan à partir des chiffres, à chaque synchro.
- **Jeu** (`src/game.js`, sans IA) : 10 XP par exercice + 10 XP par tonne, +50 séance parfaite, +150 semaine complète ; 1RM estimés via la table RPE ; charges suggérées pour la prochaine séance.
