import test from 'node:test';
import assert from 'node:assert/strict';
import {episodeEvidence,eligibleEpisodeRelease} from '../episode-match.js';
import {parseLanguages,buildQueries,languageFit,titleMatches,titleVariants} from '../sources.js';
test('strict matching includes anime and alternative numbering',()=>{
  assert.equal(eligibleEpisodeRelease('Anime - 04 [1080p]',1,1),false);
  assert.equal(eligibleEpisodeRelease('Anime - 04 [1080p]',1,4),true);
  assert.equal(eligibleEpisodeRelease('Anime - 04 [1080p]',2,4),false);
  assert.equal(eligibleEpisodeRelease('Show.1x04.German',1,4),true);
  assert.equal(eligibleEpisodeRelease('Show Season 2 Episode 4',2,4),true);
  assert.equal(eligibleEpisodeRelease('Show.S02.1080p',2,4),true);
  assert.equal(eligibleEpisodeRelease('Show.1080p',1,4),false);
  assert.equal(episodeEvidence('Show.S01E01-E04').kind,'ambiguous');
});
test('language claims are evidence-based, not assumed English',()=>{
  assert.deepEqual(parseLanguages('Show German S01E04','Show').languages,['de']);
  assert.deepEqual(parseLanguages('Show.S01E04.German.English.Subtitles').languages,['de']);
  assert.deepEqual(parseLanguages('Anime - 04 [1080p]').languages,['unknown']);
  assert.deepEqual(parseLanguages('Anime S01E04 Dual Audio Japanese').languages,['ja','multi']);
  assert.equal(languageFit(parseLanguages('Show German S01E04','Show'),'en').match,'other');
});
test('anime search includes episode-only queries',()=>{
  assert.ok(buildQueries({type:'tv',title:'Anime',season:1,episode:4,anime:true}).includes('Anime - 04'));
});

test('Unicode anime titles and romanized aliases remain searchable',()=>{
  assert.equal(titleMatches('[Group] 呪術廻戦 - 04 [1080p]',titleVariants('呪術廻戦')),true);
  assert.equal(titleMatches('[Group] 呪術廻戦 - 04 [1080p]',titleVariants('鬼滅の刃')),false);
  const queries=buildQueries({type:'tv',title:'Jujutsu Kaisen',altTitles:['呪術廻戦'],season:1,episode:4,anime:true});
  assert.ok(queries.includes('呪術廻戦 - 04'));
});
