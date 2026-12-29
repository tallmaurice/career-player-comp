// =============================================================================
// Quiz answers turned around: one rule per option, all 8 questions x 5 options (round 6, 12/17).
// answerClaims (claim-floors.ts) reads this table. Each option says:
//   key   which answer text it is (matched on the answer the person gave)
//   says  the direction it states, in words (documentation)
//   own   the words a faithful restatement uses (the generated cite rule stops at them)
//   wrong the stances a writer swaps in when the answer is turned around (checked right after "you say",
//         "you describe it as", "your answer says", "the quiz says"...). Stances (`own`) of the other options of
//         the same question are added automatically when CROSS is on for the question.
//   bad   flat reversals that need no "you say": the opposite behavior stated as fact.
// Patterns are regex source or regexes, case-insensitive. No network.
// =============================================================================

export type AnswerRule = { q: number; key: RegExp; says: string; own: string; wrong?: string; bad?: RegExp[] };

// "you say", "you describe it as", "your answer says", "the quiz answer has you": the report quoting the answer.
export const CITE = String.raw`\b(?:you(?: may| might| probably| still| also| always| even| really| keep| continue to)? (?:say|said|claim|insist|describe|call|frame|pitch|sell|present|see|picture|think|believe|swear|write|tell (?:people|everyone|yourself|us)|consider yourself|answered|picked|chose|put it as|treat)|your (?:quiz )?(?:answer|answers|pick|self-report)(?: (?:says|said|claims|puts|has|reads|calls|insists))?|the quiz(?: answer)?(?: says| said| has you| puts you| calls)|self-report (?:says|has|puts|claims))\b`;
// Between the cite and the stance: no negation, no contrast, no "people think", none of the answer's own words.
const GUARD = String.raw`(?:\b(?:no|not|never|nothing|nobody|without|neither|nor|instead|rather|but|yet|though|although|while|whereas|unless|people|others|everyone|everybody|they|colleagues|coworkers|folks|assum\w+|expect\w+)\b|n['’]t\b)`;

export const CROSS: Record<number, boolean> = { 1: false, 2: false, 3: false, 4: false, 5: false, 6: false, 7: false, 8: false };

export const ANSWER_TABLE: AnswerRule[] = [
  // ---- 1 ALTITUDE ---------------------------------------------------------------------------
  {
    q: 1, key: /built it from nothing/i, says: "built it from nothing (a builder, not a caretaker)",
    own: String.raw`from (?:nothing|scratch)|ground up|\bbuilt\b|\bbuilder\b|\bstart\w* (?:it|things)`,
    wrong: String.raw`inherit\w*|took over|walked into|(?:kept|keep|keeping) (?:it|things|the \w+) (?:running|humming)|(?:ran|run|running) (?:something|things) already|fixed (?:what|something)|rebuilt (?:what|something) (?:broken|failing)`,
    bad: [/\byou(?:'re| are) (?:a|an) (?:caretaker|maintainer|custodian|inheritor)\b/i, /\b(?:never|didn'?t|don'?t|did not) (?:built?|start|started) (?:anything|a thing|things|it) from (?:nothing|scratch)\b/i, /\byou(?:'re| are) (?:a )?keeper,? not a builder\b/i],
  },
  {
    q: 1, key: /took something broken and fixed it/i, says: "took something broken and fixed it (a fixer)",
    own: String.raw`broken|\bfix\w*|\brepair\w*|turn\w* (?:it )?around|rescu\w+|salvag\w+`,
    wrong: String.raw`built (?:it |things? )?from (?:nothing|scratch)|started (?:it|things) from (?:nothing|scratch)|(?:kept|keep) (?:it|things) (?:running|humming)|(?:ran|run) (?:something|things) already (?:working|running)`,
    bad: [/\byou (?:never|don'?t|didn'?t|rarely) (?:fix|repair|rescue|salvage)\w*\b/i, /\byou (?:break|broke) (?:things|what|it)\b/i, /\bnever (?:fixed|repaired) (?:anything|a thing)\b/i],
  },
  {
    q: 1, key: /ran something already working/i, says: "ran something already working and kept it humming (an operator)",
    own: String.raw`already (?:working|running)|humming|keep\w* (?:it|things|the \w+) running|steady operator|caretak\w+`,
    wrong: String.raw`built (?:it |things? )?from (?:nothing|scratch)|fixed (?:something|what|things) (?:broken|failing)|rescu\w+|turn\w* (?:it |things )?around`,
    bad: [/\byou (?:never|don'?t|can'?t|couldn'?t) (?:just )?(?:keep|run|maintain)\w* (?:things|it|anything|a thing) (?:running|humming|going)\b/i, /\byou(?:'d| would) rather (?:break|tear down|blow up)\b/i, /\byou can'?t leave (?:a|what'?s) working\b/i, /\btear\w* down what(?:'s| is) working\b/i],
  },
  {
    q: 1, key: /made a good team better from inside/i, says: "made a good team better from inside it (inside, not above or outside)",
    own: String.raw`from (?:the )?inside|team (?:better|stronger)|(?:made|make|makes|making) (?:a |the )?(?:good )?team`,
    wrong: String.raw`from (?:the )?outside|from above|from the top|stood (?:apart|outside)|apart from the team|(?:alone|solo)`,
    bad: [/\byou (?:never|didn'?t|don'?t|rarely) (?:make|made|makes|improve|improved) (?:a |the )?teams?\b[^.]{0,12}\b(?:better|stronger)\b/i, /\b(?:made|make|makes) (?:the|a) teams? worse\b/i, /\byou(?:'re| are) (?:a )?lone wolf\b/i, /\b(?:work|worked|works) (?:apart|outside) (?:from )?(?:the|a) team\b/i],
  },
  {
    q: 1, key: /got really good at one specific thing/i, says: "got really good at one specific thing (a specialist)",
    own: String.raw`one (?:specific )?(?:thing|craft|lane)|specialist|specializ\w+|\bmaster\w*|deep(?:ly)? (?:in|at)`,
    wrong: String.raw`generalist|jack[- ]of[- ]all|(?:good|great|strong) at everything|do(?:es)? everything|a bit of everything|(?:many|lots of|a lot of) (?:things|skills|hats)`,
    bad: [/\bjack[- ]of[- ]all[- ]trades\b/i, /\byou(?:'re| are) (?:a |an )?(?:true |born |natural )?generalist\b/i, /\byou never (?:specialized|mastered)\b/i, /\bgood at everything\b/i],
  },

  // ---- 2 SCOPE ------------------------------------------------------------------------------
  {
    q: 2, key: /^mostly solo/i, says: "pulled it off mostly solo",
    own: String.raw`\bsolo\b|\balone\b|by yourself|on your own|one[- ]man|single-?handed|yourself`,
    wrong: String.raw`(?:with|led|leading|running|ran|managed|managing) (?:a |the |your )?(?:crew|team|staff|desk|squad)|(?:big|large) (?:team|operation)|a team behind`,
    bad: [/\byou (?:never|don'?t|rarely) (?:work|worked|works|build|built|do|did)\w* (?:\w+ )?(?:alone|solo|on your own)\b/i, /\bnot (?:a )?(?:solo|one-man)\b/i, /\byou can'?t work alone\b/i],
  },
  {
    q: 2, key: /small crew I led/i, says: "pulled it off with a small crew I led",
    own: String.raw`\bcrew\b|small (?:team|crew|desk)|\bled\b|\bleading\b`,
    wrong: String.raw`\bsolo\b|\balone\b|by yourself|on your own|one[- ]man|single-?handed|(?:big|large) (?:team|operation)|\barmy\b|\bfollowed\b|(?:one|a) cog|piece of (?:a )?(?:big|larger)`,
    bad: [/\bnever led (?:a |the |any )?(?:crew|team|anyone|people)\b/i, /\byou (?:don'?t|didn'?t|never|can'?t) (?:lead|manage)\b/i, /\byou(?:'re| are) (?:a |just a )?follower\b/i],
  },
  {
    q: 2, key: /one piece of a big team/i, says: "pulled it off as one piece of a big team",
    own: String.raw`one piece|piece of|part of (?:a|the) (?:big|large)|big team|large team|\bcog\b`,
    wrong: String.raw`\bsolo\b|\balone\b|on your own|by yourself|ran (?:the whole|everything)|led (?:the|a|everything)|(?:small|your own) crew|in charge of (?:everything|the whole)`,
    bad: [/\byou (?:never|don'?t) (?:work|worked) (?:in|as part of) (?:a )?team\b/i],
  },
  {
    q: 2, key: /running a large operation/i, says: "pulled it off by running a large operation",
    own: String.raw`large operation|big operation|\bran\b|\brun\w*|\bmanag\w+`,
    wrong: String.raw`\bsolo\b|\balone\b|small crew|one piece|a (?:small|tiny) (?:shop|team|crew)|one cog|part of (?:a|the) team`,
    bad: [/\bnever (?:ran|run|runs) (?:a )?(?:large|big) operation\b/i, /\byou(?:'ve| have) never (?:run|ran) anything (?:large|big)\b/i],
  },
  {
    q: 2, key: /quietly, while other people got the credit/i, says: "pulled it off quietly while other people got the credit",
    own: String.raw`quiet\w*|(?:other people|others|someone else|they|the \w+) (?:got|get|took|take) (?:the )?credit`,
    wrong: String.raw`(?:took|taking|got|getting|claimed|claim|earned) (?:all )?(?:the|your) (?:credit|glory)|publicly|credit (?:came|went|landed|lands) (?:to|on) you|in the spotlight|got the (?:glory|headline)|loudly|out loud|every(?:one|body) knew`,
    bad: [/(?<!\b(?:let|lets|allow|allows|help|helps|want|wants|wish|ask|asks)\s)\byou (?:always |usually |often )?(?:took|take|claimed|claim) (?:all )?(?:the |your )?(?:credit|glory)\b/i, /\bcredit (?:always )?(?:landed|lands|went|goes|came|comes) (?:on|to) you\b/i, /\byou (?:are|'re) (?:loud|vocal) about (?:your|the) (?:wins|work)\b/i, /\byou(?:'re| are) (?:a )?(?:glory|credit|spotlight)[- ](?:hog|hound|seeker)\b/i],
  },

  // ---- 3 TEMPERAMENT ------------------------------------------------------------------------
  {
    q: 3, key: /takes the last shot/i, says: "takes the last shot",
    own: String.raw`last shot|big shot|final shot|takes? (?:the|it)|\bcloser\b`,
    wrong: String.raw`(?:set|sets|setting) up (?:whoever|others|everyone)|(?:pass|passes|passed) (?:it )?(?:off|to)|(?:hand|hands|handed) (?:it )?off|\bdefer\w*|let (?:someone|others|somebody) else (?:take|shoot|finish)|(?:keep|keeps|kept) everyone calm|saw it coming and planned|ugly work`,
    bad: [/\byou (?:never|don'?t|rarely) (?:take|took|takes) the (?:last|big|final) shot\b/i, /\byou (?:duck|avoid|dodge|shy (?:away )?from|pass on) the (?:last|big|final) shot\b/i, /\byou pass (?:it|the ball) (?:off )?(?:when|in) (?:the )?(?:crunch|clutch)\b/i, /\byou don'?t want the (?:ball|shot)\b/i],
  },
  {
    q: 3, key: /sets up whoever takes it/i, says: "sets up whoever takes the shot (the assist, not the shot)",
    own: String.raw`sets? up|assist|facilitat\w+|feed\w* (?:the|them)`,
    wrong: String.raw`(?:take|took|takes) (?:the )?(?:last|big|final) shot|take the shot yourself|\bthe closer\b|take over|want the (?:last )?(?:shot|ball)`,
    bad: [/\byou (?:take|took|takes) the (?:last|big|final) shot\b/i, /\byou want the (?:last shot|ball)\b/i, /\byou(?:'re| are) (?:the|a) closer\b/i, /\byou (?:hog|hogged) the (?:ball|shot)\b/i, /\byou never (?:pass|set\w* up)\b/i],
  },
  {
    q: 3, key: /keeps everyone calm/i, says: "keeps everyone calm",
    own: String.raw`\bcalm\w*|steady (?:the|everyone)|settl\w+|composure`,
    wrong: String.raw`(?:rattle|rattles|panic|panics|spook|spooks|frantic|stress\w*)|(?:take|takes|took) the (?:last|big) shot|ugly work|saw it coming`,
    bad: [/\byou (?:rattle|panic|spook|stress out|shake) (?:the )?(?:room|team|everyone|people|others)\b/i, /\byou(?:'re| are) (?:the one who )?(?:panic\w*|rattl\w+|frantic)\b/i, /\byou (?:never|don'?t) (?:keep|kept|keeps) (?:the room|everyone|anyone) calm\b/i, /\byou lose your (?:cool|composure|head)\b/i],
  },
  {
    q: 3, key: /does the ugly work nobody will touch/i, says: "does the ugly work nobody will touch",
    own: String.raw`ugly (?:work|shift|job)|nobody will touch|thankless|grunt work|dirty work`,
    wrong: String.raw`(?:the )?(?:glory|spotlight|last shot|big moments?|glamou?r\w*|headlines?)|delegat\w+|(?:hand|hands|handed) (?:it )?off|(?:pass|passes|passed) (?:the )?(?:work|task)|leave (?:the )?(?:ugly|grunt|dirty) work to|saw it coming|keeps? everyone calm`,
    bad: [/\byou (?:avoid|dodge|duck|skip|pass off|hand off|delegate|leave) (?:the )?(?:ugly|grunt|dirty|thankless|unglamorous)\w* (?:work|jobs?|tasks?)\b/i, /\byou never (?:touch\w*|do\w*|take\w*) (?:the )?(?:ugly|grunt|dirty|thankless|unglamorous) work\b/i, /\b(?:above|too good for) (?:the )?(?:grunt|ugly|dirty) work\b/i, /\byou(?:'re| are) (?:a )?(?:glory|spotlight)\w*/i],
  },
  {
    q: 3, key: /already saw it coming and planned/i, says: "already saw it coming and planned for it",
    own: String.raw`saw it coming|planned (?:for|ahead)|\bplanner\b|\bahead of\b|anticipat\w+|prepared`,
    wrong: String.raw`improvis\w*|\bwing(?:s|ed|ing)? it|(?:make|made|making) it up|(?:on|by) the fly|surpris\w+|caught (?:off guard|flat)|\breact\w*|scrambl\w+|ad[- ]lib|(?:the )?last shot|keeps? everyone calm|ugly work`,
    bad: [/\byou (?:never|didn'?t|don'?t) (?:plan|see it coming|prepare)\w*/i, /\byou(?:'re| are) (?:always |usually )?(?:caught off guard|surprised|reactive)\b/i, /\byou (?:never|don'?t|didn'?t) see (?:it|anything) coming\b/i],
  },

  // ---- 4 ARC --------------------------------------------------------------------------------
  {
    q: 4, key: /one lane, gone deep/i, says: "one lane, gone deep",
    own: String.raw`one lane|\bdeep\b|same lane|single lane`,
    wrong: String.raw`reinvent\w*|pivot\w*|(?:many|lots of|a lot of) (?:stops|lanes|careers|jobs|fields)|(?:several|multiple|two|three|many) (?:careers|lanes|fields|industries)|all over the (?:map|place)|hopp\w* (?:from|between|around)|slow burn`,
    bad: [/\byou(?:'re| are) (?:a )?(?:job[- ]hopper|drifter|wanderer)\b/i, /\byou (?:never|didn'?t|don'?t) (?:stay|stayed|stays) in (?:one|a) lane\b/i],
  },
  {
    q: 4, key: /steady climb up one ladder/i, says: "a steady climb up one ladder",
    own: String.raw`steady|\bladder\b|\bclimb\w*|rung`,
    wrong: String.raw`reinvent\w*|pivot\w*|(?:a lot of|many|several) (?:stops|careers|lanes|fields)|zig-?zag\w*|sideways|slow burn|hopp\w*|landed on (?:your|my) feet|one lane`,
    bad: [/\byou (?:never|didn'?t) (?:climb|move up)\b/i, /\byou(?:'re| are) (?:a )?(?:job[- ]hopper|drifter)\b/i, /\bnever (?:climbed|moved up)\b/i],
  },
  {
    q: 4, key: /couple of full reinventions/i, says: "a couple of full reinventions",
    own: String.raw`reinvent\w*|a couple of|new (?:career|start)|starting over|restart\w*`,
    wrong: String.raw`one lane|one ladder|steady climb|straight (?:line|up)|never (?:changed|switched)|(?:single|one) (?:career|track|path)|same (?:lane|job|thing) (?:the whole|for)`,
    bad: [/\byou never (?:reinvent\w*|changed careers|switched careers)\b/i, /\bone (?:unbroken|straight) (?:line|lane)\b/i, /\byou(?:'ve| have) (?:only|never) (?:had|done) one (?:career|lane|thing)\b/i],
  },
  {
    q: 4, key: /lot of stops, but I always land on my feet/i, says: "a lot of stops, but always landing on my feet",
    own: String.raw`land\w* on (?:your|my) feet|lot of stops|many stops|stops`,
    wrong: String.raw`one lane|one ladder|steady climb|stayed put|loyal\w*|never (?:left|moved)|(?:stumbl|fell|fall)\w*|crash\w*|couldn'?t (?:hold|keep)`,
    bad: [/\byou never (?:landed|land|lands) on your feet\b/i, /\byou (?:stay|stayed|stays) put\b/i, /\byou(?:'re| are) (?:a )?lifer\b/i],
  },
  {
    q: 4, key: /slow burn that took a while to click/i, says: "a slow burn that took a while to click",
    own: String.raw`slow burn|took a while|\bclick\w*|late bloom\w*`,
    wrong: String.raw`overnight|(?:instant|immediate|quick|fast) (?:success|rise|climb|start)|rocket\w*|(?:early|young) (?:star|success|prodigy)|prodigy|clicked (?:right )?away|from day one`,
    bad: [/\bovernight (?:success|star|rise)\b/i, /\b(?:prodigy|wunderkind)\b/i, /\byou (?:clicked|took off) (?:right )?(?:away|immediately|from day one)\b/i],
  },

  // ---- 5 CONFLICT ---------------------------------------------------------------------------
  {
    q: 5, key: /say it to their face/i, says: "says it to their face, fast",
    own: String.raw`to their face|face to face|\bfast\b|directly|head-on|straight (?:up|away)`,
    wrong: String.raw`\bavoid\w*|quietly (?:cover|absorb|eat|fix|handle|let)\w*|(?:go|went|going) over|(?:cover|covered|covering) for|stay\w* out|(?:wait|waiting|waits) (?:and|it out)|coach\w* (?:them )?up|sit on it|let it slide`,
    bad: [/\b(?:avoids?|ducks?|dodges?|skips?)\s+(?:the\s+)?(?:conflict|confrontation|hard conversations?)\b/i, /\bgo(?:es)? over (?:their|people'?s|someone'?s) heads?\b/i, /\bquietly cover/i, /\byou (?:wait (?:and see|it out|for it to blow over)|let it (?:slide|sit|fester)|sit on it)\b/i, /\byou (?:sugar-?coat|soft-?pedal|tiptoe)\b/i],
  },
  {
    q: 5, key: /go over their head/i, says: "goes over their head",
    own: String.raw`over (?:their|his|her) head|escalat\w+|to (?:the|their|your) boss`,
    wrong: String.raw`(?:say|said|says) it to their face|face to face|\bdirectly\b|\bcoach\w*|\bcover\w*|stay\w* out|handle\w* it (?:yourself|directly|one-on-one)`,
    bad: [/\bsays? it to (?:their|the|your|his|her) face\b/i, /\bnever go(?:es)? over\b/i, /\byou never (?:escalate|go to (?:your |the )?boss)\b/i],
  },
  {
    q: 5, key: /quietly cover it/i, says: "quietly covers it and resents it a little",
    own: String.raw`quietly cover\w*|resent\w*|cover\w* (?:it|for)`,
    wrong: String.raw`(?:say|said|says) it to their face|confront\w*|(?:go|went) over|\bcoach\w*|don'?t mind|(?:without|no) resent\w*|(?:happily|gladly|cheerfully) (?:cover|pick)\w*|at peace|never resent`,
    bad: [/\bsays? it to (?:their|the) face\b/i, /\bconfronts? (?:them|people|it) (?:head-on|directly)\b/i, /\byou (?:never|don'?t) resent\b/i, /\b(?:without|no) (?:any )?resentment\b/i, /\byou (?:call|calls) (?:it|them) out\b/i, /\byou cover (?:for them )?(?:happily|gladly|without (?:a )?(?:complaint|resentment))\b/i],
  },
  {
    q: 5, key: /try to coach them up/i, says: "tries to coach them up",
    own: String.raw`coach\w*`,
    wrong: String.raw`\b(?:replac\w*|fire[sd]?|firing|cut(?:s|ting)?|bench\w*|trad(?:e|es|ed|ing) away)\b|(?:say|said|says) it to their face|confront\w*|(?:go|went) over|cover\w* (?:for them|it)|stay\w* out|(?:give|gave) up on|(?:write|wrote) (?:them )?off|(?:push|pushed|shov)\w* (?:them )?out`,
    bad: [
      /\b(?:rather than|instead of|not|never|without|over|n[o']t)\s+(?:\w+\s+){0,2}?coach(?:ing|ed|es)?\b/i,
      /\breplac\w*\b[^.]{0,40}\b(?:rather than|instead of)\b/i,
      /\b(?:cuts?|fires?|replaces?|swaps? out|trades? away|benches)\s+(?:the\s+)?(?:weak|struggling|slow|underperform\w*)\b/i,
      /\bnever coach/i,
      /\byou (?:write|wrote) (?:them|people) off\b/i, /\byou (?:push|pushed) (?:them|people) out\b/i,
    ],
  },
  {
    q: 5, key: /stay out of it/i, says: "stays out of it (not my call)",
    own: String.raw`stay\w* out|not (?:your|my) call|hands off|keep\w* out`,
    wrong: String.raw`(?:wade|step|stepp|jump|dive)\w* in|(?:say|said|says) it to their face|confront\w*|(?:go|went) over|\bcoach\w*|cover\w* for|intervene\w*|take\w* charge`,
    bad: [/\bsteps? in\b/i, /\bcoach(?:es|ed)? (?:them|people) up\b/i, /\bsays? it to (?:their|the) face\b/i, /\byou (?:wade|jump|dive) in\b/i, /\byou (?:always )?intervene\b/i],
  },

  // ---- 6 SELF-IMAGE GAP ---------------------------------------------------------------------
  {
    q: 6, key: /think I run more than I do/i, says: "others think I run more than I do (she does not claim it)",
    own: String.raw`run more than|more than you do|more than you did`,
    wrong: String.raw`run (?:more|the whole|everything|the place|the building)|(?:are|'re) in charge|(?:are|'re) the one (?:who )?(?:runs?|running|in charge|calls)|(?:own|owned|owns) (?:the|everything)|call\w* the shots|(?:are|'re) the boss|(?:are|'re) running the`,
    bad: [
      /\byou (?:say|claim|think|insist|believe)\s+you run (?:more|the whole|everything)\b/i, /\bself-report says you run more\b/i,
      // 12/17 r5c: "You say you're the one who runs the place" (screenshot), "You think the credit lands on you for
      // more than you did" (report). Others overrate her; she doesn't.
      /\byou (?:say|claim|think|insist|believe|tell people)\s+you(?:['’]re| are)\s+(?:the one|the person|who)\b[^.]{0,12}\bruns?\b/i,
      /\byou think\b[^.]{0,40}\bmore than you (?:do|did)\b/i,
      /\byou (?:take|took|claim\w*) (?:credit|ownership) for (?:more|everything)\b/i,
    ],
  },
  {
    q: 6, key: /think I'm chill, I'm keeping score/i, says: "others think I'm chill, I'm keeping score",
    own: String.raw`keep\w* score|keeping score|chill|(?:keep|keeps) (?:a )?(?:tally|count|tab)s?`,
    wrong: String.raw`(?:are|'re) (?:chill|easygoing|relaxed|laid-?back|generous)|let (?:it|things) (?:go|slide)|forgive\w*`,
    bad: [/\byou (?:say|claim|insist)\s+you(?:'re| are) chill\b/i, /\byou (?:don'?t|never|do not) keep(?:ing)? (?:score|a tally|track)\b/i, /\byou (?:don'?t|never) hold (?:a )?grudges?\b/i, /\byou (?:say|claim|insist|swear)\b[^.;,]{0,15}\b(?:don'?t|never|do not) keep(?:ing)? (?:score|a tally|track)/i, /\b(?:forget|forgive)s? (?:everything|easily)\b/i],
  },
  {
    q: 6, key: /underestimate me until they need me/i, says: "others underestimate me until they need me",
    own: String.raw`underestimat\w+ (?:you|me)|until (?:they|the \w+) need|overlooked until`,
    wrong: String.raw`overestimate\w*|over-?rate\w*|(?:already|always) (?:the|a) (?:star|face|first call)`,
    bad: [/\byou (?:underestimate|undersell|underrate|undervalue) (?:yourself|your own)\b/i, /\b(?:sell|selling|sold) yourself short\b/i, /\byou (?:overestimate|overrate|oversell)\b/i, /\b(?:nobody|no one) (?:ever )?underestimates you\b/i, /\bthey (?:don'?t|never) underestimate you\b/i, /\b(?:without once|never|not once) (?:being|been|getting) underestimated\b/i, /\b(?:everyone|everybody) (?:already )?(?:knows|sees|rates|respects) (?:what you|you)\b[^.]{0,30}\bfrom (?:day one|the start)\b/i],
  },
  {
    q: 6, key: /think I love this, I'm just good at it/i, says: "others think I love this, I'm just good at it (she does not say she loves it)",
    own: String.raw`just good at|good at it|think you love|assume you love`,
    wrong: String.raw`(?:love|loves|loved) (?:the|this|it|your|what you do)|in love with|passionate|live for|lives for`,
    bad: [/\b(?:says?|claims?|insists?)\s+(?:she|he|you|they)\s+loves?\b/i, /\byou love (?:the|this|it|your)\b/i, /\byou(?:'re| are) driven by (?:love|passion)\b/i],
  },
  {
    q: 6, key: /think I have a plan, I'm improvising/i, says: "others think I have a plan, I'm improvising (she says improvising)",
    own: String.raw`improvis\w*|\bwing\w* it|make\w* it up|on the fly|ad[- ]lib\w*|finds? the (?:menu|plan)`,
    wrong: String.raw`(?:a|the|every|your|each) (?:plan|strategy|blueprint|roadmap)\b(?!\s+(?:is|was|were)\s+(?:out|gone|thrown|a lie|a myth))|\bplanned\b|\bplanner\b|\bstrategist\b`,
    bad: [
      // 12/17 r5c final run (cook): "still describe every rung as a plan" (screenshot), "Says there's a plan" (badge),
      // "You may think of yourself as the one with the plan" (report).
      /\bdescrib\w*\b[^.]{0,40}\bas (?:a|the|your) plan\b/i, /\bsays?\s+(?:there['’]s|there is|he has|she has|you have|they have|it['’]s)\s+(?:a|the) plan\b/i,
      /\byou (?:may |might |probably )?(?:think|see) of yourself as\b[^.]{0,30}\bplan\b/i,
      /\bcalls? (?:it|the \w+) a plan\b/i, /\byou (?:describe|call|frame|pitch|sell)\b[^.]{0,40}\bas a plan\b/i, /\byou (?:say|claim|insist)\b(?:(?!\b(?:no|not|never|without|but|though|while)\b|n['’]t\b)[^.;,!?]){0,20}\b(?:planned|a plan|the plan)\b(?!\s+(?:is|was|were)\s+(?:out|gone|thrown|a lie|a myth))/i, /\bself-image\b[^.]{0,30}\b(?:strategist|planner)\b/i, /\byour confidence says you planned\b/i,
      /\byou (?:never|don'?t|do not) improvis\w+/i, /\byou (?:never|don'?t) wing it\b/i,
    ],
  },

  // ---- 7 ENDGAME ----------------------------------------------------------------------------
  {
    q: 7, key: /running the whole thing/i, says: "wants to be running the whole thing",
    own: String.raw`running the whole|run the whole|in charge|top job|run(?:ning)? (?:it|everything)`,
    wrong: String.raw`best in the building|(?:on|out on) your own|your own (?:shop|thing|company)|still here|not sure|content (?:where|to)`,
    bad: [/\byou (?:don'?t|never|do not) want to (?:run|be in charge|lead)\b/i, /\b(?:no|zero) (?:interest|desire|appetite) (?:in|for) (?:running|leading|the top job|being in charge)\b/i, /\byou (?:avoid|dodge|shun) (?:the )?(?:top job|management|leadership)\b/i, /\bhappy to (?:follow|stay in the second chair)\b/i],
  },
  {
    q: 7, key: /best in the building at one craft/i, says: "wants to be best in the building at one craft",
    own: String.raw`best in the building|one craft|\bcraft\b|master\w*|best at`,
    wrong: String.raw`run(?:ning)? the whole|in charge|(?:top|the) (?:job|chair)|(?:out )?on your own|your own (?:thing|shop|company)|not sure|still here|still steady|(?:manag\w+|lead\w+) (?:the|a) (?:whole|everything)`,
    bad: [/\byou (?:don'?t|never) (?:care about|want to be) (?:the )?(?:best|great|good) at\b/i, /\byou (?:want|chase|are chasing|'re chasing) the (?:corner office|top job)\b/i, /\b(?:no|zero) (?:interest|desire) in (?:craft|mastery)\b/i],
  },
  {
    q: 7, key: /out on my own, built something mine/i, says: "wants to be out on their own, having built something theirs",
    own: String.raw`on your own|your own (?:thing|shop|company|name|boss)|something (?:of )?your own|something yours|\bmine\b`,
    wrong: String.raw`(?:for|under|inside) (?:a|the|another|someone else'?s) (?:big|large)? ?(?:company|corporation|org\w*|employer|boss)|(?:stay|stays|staying|still) (?:at|in|with) (?:the same|a big)|run\w* someone else'?s|corner office|best in the building|not sure|still here`,
    bad: [/\byou (?:don'?t|never|do not) want (?:to )?(?:work for yourself|be your own boss|go (?:out )?on your own|start (?:your own|something))\b/i, /\b(?:happier|happy|rather|prefer)\b[^.]{0,15}\b(?:for|inside) (?:someone else|a (?:big|large) (?:company|org\w*))\b/i, /\byou(?:'re| are) (?:a )?(?:company|corporate) (?:man|woman|lifer|person)\b/i],
  },
  {
    q: 7, key: /still here, still steady/i, says: "still here, still steady is the win",
    own: String.raw`still here|still steady|steady|\bstay\w* (?:put|here)`,
    wrong: String.raw`\bclimb\w*|\brise\b|rising|run(?:ning)? the whole|(?:out )?on your own|your own (?:thing|shop|company)|(?:the )?(?:top|corner office)|(?:best|great) in the (?:building|league|world)|chasing|restless|(?:next|bigger) (?:thing|job|rung|step)|not sure`,
    bad: [/\byou (?:never|won'?t|can'?t|don'?t) (?:settle|sit still|stay put|stand still)\b/i, /\byou(?:'re| are) (?:always )?(?:restless|chasing|climbing|hungry for (?:more|the next))\b/i, /\byou (?:want|need|crave|chase) (?:the )?(?:next|bigger) (?:job|title|rung|promotion|step)\b/i, /\bsteady (?:isn'?t|is not|won'?t be) (?:enough|the win)\b/i],
  },
  {
    q: 7, key: /not sure, and fine with that/i, says: "honestly not sure, and fine with that",
    own: String.raw`not sure|fine with (?:that|it)|open[- ]ended|no (?:set )?plan`,
    wrong: String.raw`(?:a|the|your) (?:ten-year|10-year|long-term|five-year|clear)? ?(?:plan|map|roadmap|blueprint|goal)|(?:know|knows|knew) (?:exactly|precisely|just) (?:what|where)|certain|driven|determined|chasing|still here|still steady`,
    bad: [/\byou (?:know|knew) exactly (?:what|where|how)\b/i, /\byou (?:have|had|keep|kept) (?:a|the|your) (?:ten-year|10-year|long-term|five-year|clear) plan\b/i, /\byou (?:always )?(?:knew|know) where you(?:'re| are) (?:going|headed)\b/i, /\b(?:not|n't) (?:fine|ok|okay|at peace) with (?:that|it|not knowing)\b/i, /\byou(?:'re| are) (?:lost|aimless|adrift)\b/i],
  },

  // ---- 8 MOTIVATION -------------------------------------------------------------------------
  {
    q: 8, key: /^winning/i, says: "what keeps them in it is winning",
    own: String.raw`winning|winner|\bwins?\b`,
    wrong: String.raw`(?:for|about|by|chasing|wants?|want|after) (?:the )?(?:craft|people|paycheck|money|doubters)|love of`,
    bad: [/\byou (?:don'?t|never|do not) (?:care|mind)\w* (?:about )?(?:winning|losing)\b/i, /\b(?:losing|a loss) (?:doesn'?t|does not) (?:bother|sting|matter)\b/i, /\byou(?:'re| are) (?:not|n't) (?:competitive)\b/i, /\bwinning (?:isn'?t|is not) (?:what|why)\b/i],
  },
  {
    q: 8, key: /the craft itself/i, says: "what keeps them in it is the craft itself",
    own: String.raw`the craft|craftsmanship|\bcraft\b`,
    wrong: String.raw`(?:for|about|by|chasing|wants?|want|after) (?:the )?(?:winning|trophy|ring|scoreboard|score|paycheck|money|salary|title|promotion|recognition|credit|applause|spotlight|doubters|crowd)`,
    bad: [/\byou(?:'re| are) (?:not|n't) (?:in it|here) for the (?:craft|work)\b/i, /\byou (?:don'?t|never) (?:care|cares) (?:about )?(?:the )?(?:craft|work itself)\b/i, /\bthe (?:craft|work) (?:is|was) (?:never|not) (?:the|what) (?:point|reason|draw)\b/i, /\b(?:only|just) (?:in it )?for the (?:title|credit|money|paycheck|win|trophy|ring|applause|spotlight)\b/i],
  },
  {
    q: 8, key: /the people I'd let down/i, says: "what keeps them in it is the people they'd let down",
    own: String.raw`people (?:you|I)(?:'d| would)|let (?:them|people|the \w+) down|letting (?:them|people|the \w+) down|the (?:people|crew|team)`,
    wrong: String.raw`(?:for|about|by|chasing|wants?|want|after) (?:the )?(?:winning|craft|work itself|paycheck|money|salary|doubters|title|credit|spotlight|ego)`,
    bad: [/\byou(?:'re| are) (?:not|n't) (?:in it|here|staying) for (?:the )?(?:people|team|crew|them)\b/i, /\byou (?:don'?t|never|do not) (?:care|worry) (?:about )?(?:letting|who you let|the people)\b/i, /\byou(?:'d| would) (?:leave|walk|quit)\w* (?:without|in a heartbeat|tomorrow)\b/i],
  },
  {
    q: 8, key: /the paycheck, no shame/i, says: "what keeps them in it is the paycheck, no shame",
    own: String.raw`paycheck|(?:the )?money|\bpay\b|salary|no shame`,
    wrong: String.raw`(?:for|about|by|chasing|wants?|want|after) (?:the )?(?:craft|calling|mission|love|passion|people|team|crew|doubters|winning|higher purpose|purpose)`,
    bad: [/\byou(?:'re| are) (?:not|n't) (?:in it|here|working) for the (?:money|pay|paycheck|salary)\b/i, /\b(?:money|the paycheck|pay) (?:isn'?t|is not|was never|never was) (?:the|what|why)\b/i, /\byou (?:don'?t|never|do not) (?:care|cares) (?:about )?(?:the )?(?:money|pay|paycheck|salary)\b/i, /\byou(?:'d| would|'ll| will) (?:do|work|take) (?:it|this|the job) for free\b/i, /\byou(?:'re| are) (?:ashamed|embarrassed) (?:of|about|by) (?:the )?(?:money|paycheck|pay)\b/i],
  },
  {
    q: 8, key: /proving the doubters wrong/i, says: "what keeps them in it is proving the doubters wrong",
    own: String.raw`doubters|prov\w+ (?:them|people|everyone)? ?wrong|haters|critics`,
    wrong: String.raw`(?:for|about|by|chasing|wants?|want|after) (?:the )?(?:craft|people|paycheck|money|calling|winning)|chip on (?:your|the) shoulder`,
    bad: [/\byou(?:'re| are) (?:not|n't) (?:driven|motivated|moved) by (?:the )?(?:doubters|critics|haters|skeptics|naysayers)\b/i, /\byou (?:don'?t|never|do not) (?:care|mind|need) (?:what )?(?:the )?(?:doubters|critics|haters|skeptics|others|people) (?:think|say)\b/i, /\b(?:no|without any) chip on (?:your|the) shoulder\b/i, /\b(?:unbothered|unmoved) by (?:the )?(?:doubters|critics|haters|skeptics)\b/i, /\byou (?:never|don'?t) (?:prove|need to prove) (?:anything|anyone)\b/i],
  },
];

/** The option a given answer is, for question number q (1-based). */
export function ruleFor(q: number, answer: string): AnswerRule | undefined {
  return ANSWER_TABLE.find((r) => r.q === q && r.key.test(answer));
}

/** Compile "after the cite, within one clause, a wrong stance" into one pattern for the option. */
export function citePattern(rule: AnswerRule): RegExp | null {
  const parts = [rule.wrong ?? ""];
  if (CROSS[rule.q]) for (const o of ANSWER_TABLE) if (o.q === rule.q && o !== rule && o.own) parts.push(o.own);
  const wrong = parts.filter(Boolean).join("|");
  if (!wrong) return null;
  // The guard also stops at the answer's own words, so a faithful "you say you coach them up and cover" is left alone.
  return new RegExp(`${CITE}(?:(?!${GUARD}|(?:${rule.own}))[^.;,!?]){0,45}?(?:${wrong})`, "i");
}
