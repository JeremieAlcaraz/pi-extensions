# Éligibilité et conservation

## Refus techniques

Une epic/umbrella (canonique ou legacy), une issue assignée, verrouillée, PR elle-même, reliée à une PR/review/commit par timeline ou URL explicite, planifiée via milestone/échéance, reliée par dépendance/blocage natif, ou gérée par un cadre Factory n’est pas archivable par ce helper. Statuts actifs/contradictoires/inconnus et `done` sont refusés, comparaison canonique/legacy insensible à la casse ; aucun label n’est renommé globalement.

Une unique ancienne readiness `ready` ou `paused`, ou aucun statut, peut être proposée seulement après retrait explicite de l’engagement humain et motif obligatoire pour ce numéro. Ne pas en déduire une permission depuis l’âge. Un planning externe, une PR non liée dans les données lues ou un engagement implicite ne sont pas détectables automatiquement : vérification humaine requise. Le helper bloque les associations inconnues au lieu de détacher les relations/fermer des parents.

## Source exacte

Conserver titre/corps entier, auteur/date/corps de **tous** les commentaires, labels historiques et données source/timeline dans le snapshot embarqué. Ajouter autour de ce matériau une synthèse, questions et critères, jamais les substituer au corps initial. Les commentaires sont lus sans `limit=100` legacy et leur nombre comparé à `issue.comments`; réponses invalides/incomplètes bloquent. Il n’y a pas de redaction automatique : si nécessaire, préparer une procédure documentaire explicitement approuvée, sans tronquer silencieusement la conservation.

Les labels métier initiaux restent attachés à la source fermée. Les seuls labels supprimés sont les statuts précisément affichés dans le plan. Ne jamais poser done pour une idée non implémentée. Source/commentaires conservés en Gitea ; aucune suppression automatique de données ou Git wiki.

## Pages et index

Une page comporte un marqueur source `forge/repo` implicite via origine contrôlée et `owner/repo#N` explicite, plus un snapshot base64 déterministe des faits et de la proposition approuvée. Une référence de source compare l’origine et le pathname exact de l’URL, pas un préfixe numérique : #10/#100 ne deviennent pas #1 ; query/fragment sur le même pathname restent des liens de cette source. Une page déjà gérée n’est réutilisée que si sa conservation complète et son contenu calculé correspondent ; pas de réécriture automatique d’une page manuelle/enrichie/promue. Le snapshot est une donnée wiki non signée, pas une preuve cryptographique de consentement.

Le slug et `html_url` retournés doivent correspondre exactement à l’origine/dépôt ; aucune URL de receipt n’est suivie comme endpoint. Un slug encodé Unicode est encodé une seule fois pour le GET. Slugs traversants/ambiguës et URL foreign sont refusés ; aucun remplacement du host retourné comme dans l’ancien helper.

Ideas est conservé intégralement hors des marqueurs `pi-gitea-archive:index:start/end`. L’ancien cadre/table ou les autres introductions/listes custom sont préservés, pas migrés globalement. Les lignes nouvelles sont identifiées par repo/numéro ; doublon/différence de lien géré bloque. Une collision de titre propose un suffixe `issue N`, jamais un overwrite. Catalogue ambigu, page référant la même source sans ownership vérifiable ou index avec cadre ambigu : revue manuelle.
