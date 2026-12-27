# N0 — Test de couverture des lieux à Kinshasa (27 déc. 2026)

## Méthode
- Sources libres testées : Overture Maps (release 2026-12-16.0, RDC seulement, 6 421 lieux)
  et Foursquare OS Places (dt=2026-12-17, 1 918 lieux, Apache 2.0).
- Référence : 82 lieux trouvés avec Google Places (Text Search, 54 appels, dans la partie gratuite)
  et validés par une personne (liste témoin de 24 lieux et 58 propositions de sorties dans 10 communes).
- Un lieu est « présent » quand une source a un nom ressemblant (similarité ≥ 0,6) à 1 km au plus
  de la position validée, et « juste » quand il est à 100 m au plus. Script : `n0_mesure.py`.

## Résultats

| Source | Présent | Position à ≤ 100 m |
|---|---|---|
| Overture | 32 / 82 (39 %) | 23 / 82 (28 %) |
| Foursquare | 31 / 82 (38 %) | 23 / 82 (28 %) |
| Les deux ensemble | 39 / 82 (48 %) | |

- Sur les 24 lieux de la Gombe et de Ngaliema : 67 % présents dans l'une des deux sources au moins.
- Bien couverts : grands hôtels et lieux culturels connus, souvent à moins de 50 m.
- Mal couverts : bars, lounges, boîtes et restaurants récents, surtout hors de la Gombe
  (Lemba, Bandalungwa, Masina, Ngiri-Ngiri, Barumbu : presque tous absents).
- Foursquare : seulement 291 lieux ouverts et rafraîchis depuis moins de 24 mois.
- La mesure compare les noms : un lieu enregistré sous un autre nom (par exemple le Jardin botanique ou le Zoo)
  peut être compté absent à tort.

## Conclusions
1. Les sources libres peuvent amorcer la base (hôtels, culture, stades, églises),
   mais pas les sorties, qui sont le cœur de ZAYA.
2. La base des sorties doit venir des fiches revendiquées par les établissements, des partenaires,
   des suggestions des utilisateurs et, si besoin, d'agents de terrain.
3. La règle des 24 mois ne doit s'appliquer qu'aux lieux qui n'ont qu'une seule source.
4. Il faut un contrôle humain dans le back-office : masquer un lieu (ou un événement) de l'app et du site,
   de façon réversible, sans le supprimer.
5. Google : ne garder que le `place_id`. `data/a-valider.csv` (positions Google) doit être supprimé
   avant le 26 janvier 2027.
