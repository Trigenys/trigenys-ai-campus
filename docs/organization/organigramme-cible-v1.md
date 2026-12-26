# Organigramme cible Trigenys AI Campus — ORG v1 (ratifié)

**Statut : OWNER-RATIFIED le 2026-12-24.** Nomenclature approuvée avec trois fonctions rattachées (veille d'opportunités au Chief of Staff, recrutement et mobilisation des agents à SRV-09, médias et création à SRV-29), sans poste, service ni département supplémentaire. L'orientation V1 (7 directions, 29 services et 37 postes permanents théoriques) et l'architecture technique ont été ratifiées précédemment. Les intitulés détaillés historiques des 29 services n'ont pas pu être retrouvés exhaustivement. La présente nomenclature est donc une réconciliation, et non une restitution certaine de l'ancienne nomenclature. Le plan visuel comporte 11 pôles D01–D11 : ils deviennent des sous-directions fonctionnelles sous 7 directions hiérarchiques. Aucun pôle n'est supprimé.

## Structure et règle de comptage

- Autorité humaine souveraine (hors comptage des agents).
- Chief of Staff (1 poste logique permanent), 7 directeurs (7 postes), 29 responsables de services (29 postes) = 37 postes permanents logiques. Ce sont des identités, responsabilités, compétences, permissions et règles de continuité, pas 37 processus actifs ni 37 abonnements.
- 11 sous-directions et 15 départements : leurs responsables cumulent temporairement une fonction déléguée avec un poste existant; pas de sièges supplémentaires par défaut. Un mandat de délégation doit être explicite, révocable et limité; pas d'autorité supplémentaire implicite.
- 29 services métier hiérarchiques, 6 capacités techniques mutualisées S01–S06 hors comptage des 29. Les propriétaires de capacités sont des responsables existants.
- 87 exemples de profils d'agents élastiques (3 par service). Les profils sont un catalogue de compétences, pas une limite d'effectif; un poste peut mobiliser zéro à N sessions selon mission, disponibilité et budget. Aucun paiement ou déploiement réel déduit de cet organigramme.
- Ressources de direction, services et départements sont des nœuds d'organisation; workspace/project/room et mission restent le contexte d'application. Une Operative Room compose une équipe matricielle sans dupliquer les services ni la hiérarchie permanente.

```mermaid
flowchart TD
  OWNER[Autorité humaine souveraine] --> COS[Chief of Staff]
  COS --> DIR_ADM["Administration & Gouvernance"]
  DIR_ADM --> D01["D01 Direction générale & Gouvernance (pôle support)"]
  COS --> DIR_RD["Recherche & Développement"]
  DIR_RD --> D02["D02 Stratégie & Innovation"]
  DIR_RD --> D06["D06 Formation & Academy"]
  COS --> DIR_PROD["Product & Engineering"]
  DIR_PROD --> D03["D03 Product & Engineering"]
  COS --> DIR_TECH["Technology & Platform"]
  DIR_TECH --> D04["D04 Infrastructure & Plateforme"]
  DIR_TECH --> D05["D05 Data & Connaissance"]
  COS --> DIR_OPS["Operations & Collaboration"]
  DIR_OPS --> D07["D07 Opérations & Services"]
  DIR_OPS --> D11["D11 Expérience & Collaboration"]
  COS --> DIR_ASSUR["Assurance, Security & Compliance"]
  DIR_ASSUR --> D08["D08 Sûreté & Conformité"]
  COS --> DIR_BIZ["Business & Growth"]
  DIR_BIZ --> D09["D09 Partenariats & Écosystème"]
  DIR_BIZ --> D10["D10 Commercial & Croissance"]
```

## Nomenclature détaillée

Chaque service possède un responsable logique, et des exemples de profils opérationnels. Une fonction rattachée est assurée par le poste existant, sans siège supplémentaire.

### COS — Chief of Staff
Poste permanent. Rapporte à l'autorité humaine.

- Fonction rattachée — Veille d'opportunités : repérer, trier et présenter les opportunités utiles à l'autorité humaine, qui décide des suites.

### DIR-ADM — Administration & Gouvernance
Poste permanent : Directeur administratif / COO support. Rapporte au Chief of Staff.

#### D01 — Direction générale & Gouvernance (pôle support)

**DEP-01 — Gouvernance & documentation**

- **SRV-01 — Gouvernance et décisions** — Responsable gouvernance. Agents types : Agent secrétaire de direction ; Agent gestion des décisions ; Agent analyste organisationnel.
- **SRV-02 — Documentation et référentiels** — Responsable documentation. Agents types : Agent technical writer ; Agent archiviste ; Agent gestionnaire de référentiels.

**DEP-02 — Administration & finances**

- **SRV-03 — Finances, achats et budget** — Responsable finances. Agents types : Agent contrôleur de gestion ; Agent analyste budget ; Agent achats.
- **SRV-04 — Administration et contrats** — Responsable administration. Agents types : Agent gestionnaire administratif ; Agent analyste contractuel ; Agent gestionnaire des ressources.

### DIR-RD — Recherche & Développement
Poste permanent : Directeur R&D. Rapporte au Chief of Staff.

#### D02 — Stratégie & Innovation

**DEP-03 — Stratégie et prospective**

- **SRV-05 — Stratégie et veille** — Responsable stratégie. Agents types : Agent veille stratégique ; Agent analyste concurrentiel ; Agent prospective.

**DEP-04 — Recherche et expérimentation**

- **SRV-06 — Recherche appliquée et prototypes** — Responsable recherche. Agents types : Agent chercheur logiciel ; Agent ingénieur prototypage ; Agent évaluateur expérimental.
- **SRV-07 — Benchmark et qualification des modèles IA** — Responsable évaluation IA. Agents types : Agent évaluateur LLM ; Agent ingénieur benchmarks ; Agent analyste coût-performance.

#### D06 — Formation & Academy

**DEP-05 — Formation et compétences**

- **SRV-08 — Formation et parcours** — Responsable Academy. Agents types : Agent formateur ; Agent concepteur pédagogique ; Agent coach technique.
- **SRV-09 — Référentiel compétences et évaluation** — Responsable compétences. Agents types : Agent évaluateur de compétences ; Agent mainteneur des playbooks ; Agent curator de skills. Fonction rattachée — Recrutement et mobilisation des agents : définir le profil requis, évaluer les candidats et proposer une affectation par mission.

### DIR-PROD — Product & Engineering
Poste permanent : Directeur produit et ingénierie. Rapporte au Chief of Staff.

#### D03 — Product & Engineering

**DEP-06 — Produit et expérience**

- **SRV-10 — Product management et discovery** — Responsable produit. Agents types : Agent product manager ; Agent business analyst ; Agent product researcher.
- **SRV-11 — UX/UI et design system** — Responsable design. Agents types : Agent UX researcher ; Agent UI designer ; Agent designer d'interaction.

**DEP-07 — Ingénierie logicielle**

- **SRV-12 — Architecture applicative** — Responsable architecture. Agents types : Agent software architect ; Agent analyste intégration ; Agent architecte API.
- **SRV-13 — Backend et intégrations applicatives** — Responsable backend. Agents types : Agent backend engineer ; Agent API engineer ; Agent ingénieur intégration.
- **SRV-14 — Frontend, mobile et clients** — Responsable frontend. Agents types : Agent frontend engineer ; Agent mobile engineer ; Agent accessibility engineer.

### DIR-TECH — Technology & Platform
Poste permanent : Directeur technique / CTO. Rapporte au Chief of Staff.

#### D04 — Infrastructure & Plateforme

**DEP-08 — Infrastructure et exploitation technique**

- **SRV-15 — Cloud, réseau et SRE** — Responsable infrastructure. Agents types : Agent cloud engineer ; Agent network engineer ; Agent SRE.
- **SRV-16 — DevOps, CI/CD et outillage** — Responsable plateforme. Agents types : Agent DevOps engineer ; Agent release engineer ; Agent platform engineer.
- **SRV-17 — Bases et stockage technique** — Responsable data infrastructure. Agents types : Agent DBA ; Agent database reliability engineer ; Agent ingénieur sauvegarde.

#### D05 — Data & Connaissance

**DEP-09 — Données et connaissance**

- **SRV-18 — Data Engineering et Analytics** — Responsable données. Agents types : Agent data engineer ; Agent analytics engineer ; Agent data analyst.
- **SRV-19 — Knowledge Hub et recherche documentaire** — Responsable connaissance. Agents types : Agent knowledge engineer ; Agent documentaliste ; Agent retrieval evaluator.

### DIR-OPS — Operations & Collaboration
Poste permanent : Directeur opérations. Rapporte au Chief of Staff.

#### D07 — Opérations & Services

**DEP-10 — Pilotage et prestation**

- **SRV-20 — Delivery, portefeuille et planning** — Responsable delivery. Agents types : Agent project manager ; Agent scrum/flow facilitator ; Agent analyste portefeuille.
- **SRV-21 — Support et gestion des incidents** — Responsable support. Agents types : Agent support L1 ; Agent incident coordinator ; Agent support technique L2.

#### D11 — Expérience & Collaboration

**DEP-11 — Collaboration et expérience Campus**

- **SRV-22 — Operative Rooms et coordination inter-agents** — Responsable collaboration. Agents types : Agent room coordinator ; Agent mission facilitator ; Agent handoff coordinator.
- **SRV-23 — Expérience Campus et communication interne** — Responsable expérience. Agents types : Agent community facilitator ; Agent designer expérience Campus ; Agent rédacteur communication interne.

### DIR-ASSUR — Assurance, Security & Compliance
Poste permanent : Directeur assurance. Rapporte au Chief of Staff.

#### D08 — Sûreté & Conformité

**DEP-12 — Sécurité et risques**

- **SRV-24 — Cybersécurité et SecOps** — Responsable sécurité. Agents types : Agent SOC analyst ; Agent AppSec engineer ; Agent threat modeler.
- **SRV-25 — Risques, conformité et audit** — Responsable assurance conformité. Agents types : Agent risk analyst ; Agent compliance analyst ; Agent auditor.

**DEP-13 — Qualité indépendante**

- **SRV-26 — QA, validation et revue indépendante** — Responsable qualité. Agents types : Agent QA engineer ; Agent test automation engineer ; Agent independent reviewer.

### DIR-BIZ — Business & Growth
Poste permanent : Directeur commercial. Rapporte au Chief of Staff.

#### D09 — Partenariats & Écosystème

**DEP-14 — Partenariats et écosystème**

- **SRV-27 — Partenariats, alliances et écosystème** — Responsable partenariats. Agents types : Agent partnership analyst ; Agent veille ecosystem ; Agent partner enablement.

#### D10 — Commercial & Croissance

**DEP-15 — Ventes et acquisition**

- **SRV-28 — Ventes, prospection et relation client** — Responsable commercial. Agents types : Agent sales development ; Agent account research ; Agent customer success.
- **SRV-29 — Marketing, contenu et croissance** — Responsable croissance. Agents types : Agent growth marketer ; Agent content strategist ; Agent SEO analyst. Fonction rattachée — Médias et création : production éditoriale, audiovisuelle et créative (publications, vidéos, jeux).

## Services/capacités mutualisés transverses

Ils sont consommés par l'ensemble des directions, mais ne constituent pas des directions autonomes ni six nouveaux sièges. Ce sont des frontières logiques de la même V1 modulaire.

- **S01 — Runtime & Orchestration** : steward technique SRV-16; partenaires SRV-20, SRV-22; composants Mission scheduler, Worker runtime, Lease manager.
- **S02 — Agents & IA Multi-moteurs** : steward technique SRV-16; partenaires SRV-07, SRV-22; composants MCP connector adapter, Capability registry, Model router.
- **S03 — Storage & Actifs** : steward technique SRV-17; partenaires SRV-19, SRV-02; composants Artifact reference resolver, Backup coordinator, Storage adapter.
- **S04 — Intégrations & Connecteurs** : steward technique SRV-13; partenaires SRV-16, SRV-27; composants Connector adapter, Webhook ingestion, Registry client.
- **S05 — Identité & Autorisations** : steward technique SRV-24; partenaires SRV-25, SRV-16; composants Identity adapter, Policy evaluator, Approval guard.
- **S06 — Observabilité & FinOps** : steward technique SRV-15; partenaires SRV-03, SRV-24; composants Telemetry collector, Usage meter, Budget guard.

## Gouvernance et modes de décision

- L'autorité humaine décide des objectifs, priorités, budget, portée de release, actions sensibles et acceptation. Le Chief of Staff prépare les arbitrages et coordonne, sans s'octroyer de nouveaux droits.
- Les directeurs gèrent la capacité et les conflits interservices; les responsables de service assignent les missions dans le périmètre autorisé, définissent critères et fournissent les preuves. Un rôle logique peut être occupé par un humain, un agent ou une équipe; aucune identité de moteur n'est codée en dur.
- Les responsables de sous-direction/département sont des mandats, non des rôles de sécurité implicites. Les scopes d'accès sont explicitement affectés par projet et mission. Les fonctions Assurance et validation indépendante doivent rester séparées de l'auteur du résultat; l'autorisation finale reste souveraine.
- Un agent opérationnel possède un profil de capacités, un identifiant de session authentifié, un modèle/provider si connu, un contexte de projet minimal, un coût connu/inconnu, des limites d'action, et un mandat de mission. Un agent peut revenir sur une nouvelle mission sans autorité héritée d'une ancienne session. Aucune session persistante n'implique disponibilité permanente.
- Le routage s'effectue par capacités autorisées, exigences du projet, disponibilité observée et politique de risque/coût; les moteurs ne déterminent pas le poste. La fiche de rôle indique les activités autorisées, les activités interdites, les critères de preuve, qui revoit et quand escalader. Les communications et résultats sont tracés dans le coordinator.
- Tout changement organisationnel doit être versionné, validé avec références stables, et non destructif pour les missions historiques. L'organigramme est une configuration descriptive; il ne crée pas de compte, de permission, d'agent payé ni de service déployé.
- Les actions juridiques, financières, de production et d'accès sensibles exigent l'approbation applicable; les agents Finance/Administration/Assurance préparent analyses et dossiers, pas décisions souveraines.
- Réutiliser les services Trigenys existants et les contrats Campus. Ne pas créer une seconde implémentation d'auth, de planification, de stockage ou de facturation dans les pôles.

## Exemple matriciel : projet logiciel

Le Chief of Staff inscrit l'objectif approuvé; Operations coordonne la room; Product définit les critères; Engineering conçoit et code; Technology prépare la CI/environnement; Assurance vérifie indépendamment; Business et R&D fournissent les contributions nécessaires; Administration suit budget/documents. Chaque contribution est une mission visible avec responsable, agent(s), état, preuve et décision.
Le plan visuel doit distinguer 7 directions hiérarchiques, 11 espaces fonctionnels et 6 capacités mutualisées, sans transformer une façade de bâtiment en état opérationnel réel. Le frontend peut afficher les 11 pôles, en sélectionnant la structure hiérarchique ou les capacités; le catalogue JSON est la source de référence de l'organisation, pas une source d'autorisation.

## Lot V1 minimal

Le catalogue complet est la cible. Ne pas instancier 37 agents au lancement. Activation progressive, première vague : Chief of Staff (COS), un chef de projet (SRV-20), un développeur (DEP-07) et un contrôleur qualité (SRV-26). Les responsables pertinents Product/Engineering/Operations/Assurance/Technology suivent selon le besoin. Pilote : deux moteurs qualifiés, un projet, une mission avec revue séparée, signaux de présence honnêtes. Étendre selon les preuves et la capacité, pas par embauche simulée.

Référence machine-readable : `organization.v1.proposed.json`. Nom de fichier conservé pour la stabilité des références; son statut fait foi. Ratification, préalable à l'adoption comme catalogue canonique, obtenue le 2026-12-24. Références : #1, #3, #8, #11; architecture ratifiée dans #14.