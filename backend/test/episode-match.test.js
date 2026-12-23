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

test('part numbers, multi-season ranges and explicit season contradictions do not become season one',async()=>{
  const {episodeContext,unknownEpisodeContext,episodeMatch,episodeScope}=await import('../episode-match.js');
  // A synthetic catalog: parts are NOT identical to season numbers.
  const catalog={title:'Adventure Series',seasons:[{number:1,name:'Early Adventure & Second Adventure',episodeCount:26},{number:2,name:'Part 7: Distant Race',episodeCount:12}]};
  const ctx=episodeContext(catalog,1,1);
  assert.equal(episodeMatch('Adventure Series Part 7 Episode 01',1,1,{context:ctx}),false);
  assert.equal(episodeMatch('Adventure Series Part 7 S01E01',1,1,{context:ctx}),false);
  assert.equal(episodeMatch('Distant Race - 01',1,1,{context:ctx}),false);
  assert.equal(episodeMatch('Distant Race S01E01',1,1,{context:ctx}),false);
  assert.equal(episodeMatch('Second Adventure S01E01',1,1,{context:ctx}),false);
  assert.equal(episodeMatch('Adventure Series - 01',1,1,{context:unknownEpisodeContext()}),false);
  assert.equal(episodeMatch('Adventure Series S01E01',1,1,{context:unknownEpisodeContext()}),true);
  assert.equal(episodeMatch('Adventure Series S01E01',1,1,{context:ctx}),true);
  assert.equal(episodeMatch('Adventure Series - 01',1,1,{context:ctx}),false);
  assert.equal(eligibleEpisodeRelease('Adventure Series S01 to S05+OVAs (Part 01-06)',1,1,{context:ctx}),true);
  assert.equal(eligibleEpisodeRelease('Adventure Series Season 7 - 01',1,1),false);
  assert.equal(episodeScope('S02-S05',1,null,{collection:true}).ok,false);
  assert.equal(episodeEvidence('Adventure Series_S01E01_S02E01').kind,'ambiguous');
  assert.equal(episodeMatch('Adventure Series Part VII Episode 01',1,1),false);
  const second=episodeContext(catalog,2,1);
  assert.equal(episodeMatch('Adventure Series Part 7 Episode 01',2,1,{context:second}),true);
  assert.equal(episodeMatch('Adventure Series absolute 27',2,1,{context:second}),true);
  assert.equal(episodeMatch('Adventure Series - 27',2,1,{context:second}),false);
  assert.equal(episodeMatch('Adventure Series absolute 27',2,1),false);
});
