import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { installNonVerbalScroll } from './non-verbal-scroll-guard';

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: () => import('../views/HomeView.vue'),
  },
  {
    path: '/dataset/:registerId',
    name: 'dataset',
    component: () => import('../views/DatasetView.vue'),
    props: true,
  },
  {
    path: '/dataset/:registerId/concept/:conceptId',
    name: 'concept',
    component: () => import('../views/ConceptView.vue'),
    props: true,
  },
  {
    path: '/dataset/:registerId/stats',
    name: 'stats',
    component: () => import('../views/StatsView.vue'),
    props: true,
  },
  {
    path: '/dataset/:registerId/about',
    name: 'about',
    component: () => import('../views/PageView.vue'),
    props: true,
  },
  {
    path: '/dataset/:registerId/sources',
    name: 'sources',
    component: () => import('../views/SourcesView.vue'),
    props: true,
  },
  {
    path: '/dataset/:registerId/curation',
    name: 'curation',
    component: () => import('../views/CurationView.vue'),
    props: true,
  },
  {
    path: '/dataset/:registerId/browse',
    name: 'browse',
    component: () => import('../views/BrowseView.vue'),
    props: true,
  },
  {
    path: '/dataset/:registerId/diff/:fromEdition/:toEdition',
    name: 'edition-diff',
    component: () => import('../views/EditionDiffView.vue'),
    props: true,
  },
  {
    path: '/group/:groupId',
    name: 'group',
    component: () => import('../views/GroupView.vue'),
    props: true,
  },
  {
    path: '/group/:groupId/about',
    name: 'group-about',
    component: () => import('../views/PageView.vue'),
    props: true,
  },
  {
    path: '/search',
    name: 'search',
    component: () => import('../views/SearchView.vue'),
  },
  {
    path: '/graph',
    name: 'graph',
    component: () => import('../views/GraphView.vue'),
  },
  {
    path: '/ontology',
    name: 'ontology',
    component: () => import('../views/OntologySchemaView.vue'),
  },
  {
    path: '/proposals',
    name: 'proposals',
    component: () => import('../views/editor/ProposalsView.vue'),
  },
  {
    path: '/proposals/new',
    name: 'proposal-new',
    component: () => import('../views/editor/ProposalNewView.vue'),
  },
  {
    path: '/proposals/:id',
    name: 'proposal-detail',
    component: () => import('../views/editor/ProposalDetailView.vue'),
  },
  {
    path: '/collections',
    name: 'collections',
    component: () => import('../views/editor/CollectionView.vue'),
  },
  {
    path: '/collections/:name',
    name: 'collection-detail',
    component: () => import('../views/editor/CollectionView.vue'),
    props: true,
  },
  {
    path: '/editor/dataset/:registerId/concept/:conceptId',
    name: 'editor-concept-edit',
    component: () => import('../views/editor/ConceptEditView.vue'),
    props: true,
  },
  {
    path: '/editor/help',
    name: 'editor-help',
    component: () => import('../views/editor/EditorHelpView.vue'),
  },
  {
    path: '/ontology/class/:classId',
    name: 'ontology-class',
    component: () => import('../views/OntologySchemaView.vue'),
  },
  {
    path: '/ontology/taxonomy/:taxonomyKey',
    name: 'ontology-taxonomy',
    component: () => import('../views/OntologySchemaView.vue'),
  },
  {
    path: '/ontology/shape/:shapeId',
    name: 'ontology-shape',
    component: () => import('../views/OntologySchemaView.vue'),
  },
  {
    path: '/ontology/property/:propertyId',
    name: 'ontology-property',
    component: () => import('../views/OntologySchemaView.vue'),
  },
  {
    path: '/news',
    name: 'news',
    component: () => import('../views/NewsView.vue'),
  },
  {
    path: '/news/:postId',
    name: 'news-post',
    component: () => import('../views/NewsPostView.vue'),
    props: true,
  },
  {
    path: '/contributors',
    name: 'contributors',
    component: () => import('../views/ContributorsView.vue'),
  },
  {
    path: '/relation-types',
    redirect: '/learn/relationships',
  },
  {
    path: '/learn',
    name: 'learn',
    component: () => import('../views/learn/LearnIndexView.vue'),
  },
  {
    path: '/learn/relationships',
    name: 'learn-relationships',
    component: () => import('../views/learn/LearnRelationshipsView.vue'),
  },
  {
    path: '/learn/designations',
    name: 'learn-designations',
    component: () => import('../views/learn/LearnDesignationsView.vue'),
  },
  {
    path: '/learn/statuses',
    name: 'learn-statuses',
    component: () => import('../views/learn/LearnStatusesView.vue'),
  },
  {
    path: '/learn/inline-content',
    name: 'learn-inline-content',
    component: () => import('../views/learn/LearnInlineContentView.vue'),
  },
  {
    path: '/about',
    name: 'about-global',
    component: () => import('../views/PageView.vue'),
  },
  {
    path: '/stats',
    name: 'stats-global',
    component: () => import('../views/StatsView.vue'),
  },
  {
    path: '/resolve/:uri(.*)',
    name: 'resolve',
    component: () => import('../views/ResolveView.vue'),
  },
  {
    path: '/ask',
    name: 'ask',
    component: () => import('../views/studio/AskView.vue'),
  },
  {
    path: '/sparql',
    name: 'sparql',
    component: () => import('../views/studio/SparqlView.vue'),
  },
  {
    path: '/entities',
    name: 'entities',
    component: () => import('../views/studio/EntitiesView.vue'),
  },
  {
    path: '/entities/:entityId',
    name: 'entity',
    component: () => import('../views/studio/EntityView.vue'),
    props: true,
  },
  {
    path: '/agents',
    name: 'agents',
    component: () => import('../views/studio/AgentsView.vue'),
  },
  {
    path: '/conformance',
    name: 'conformance',
    component: () => import('../views/studio/ConformanceView.vue'),
  },
  // Catch-all for custom content pages (lowest priority)
  {
    path: '/dataset/:registerId/:page',
    name: 'dataset-page',
    component: () => import('../views/PageView.vue'),
    props: true,
  },
  {
    path: '/:slug',
    name: 'page',
    component: () => import('../views/PageView.vue'),
  },
];

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
});

installNonVerbalScroll(router);

export default router;
