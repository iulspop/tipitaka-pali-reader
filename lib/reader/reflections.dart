import 'package:shared_preferences/shared_preferences.dart';

// Each verse starts at a release paragraph ID, distinct from its verse number.
// Pāḷi from the TPR Dhammapada, English from the ePitaka English pack.
// Editorial variants omitted and line breaks added for parallel reading.
typedef Reflection = ({
  int number,
  int paragraph,
  List<(String, String)> lines
});

const reflections = <Reflection>[
  (
    number: 5,
    paragraph: 20,
    lines: [
      ("Na hi verena verāni,", "For enmities are never appeased"),
      ("sammantīdha kudācanaṃ;", "by enmity here at any time."),
      ("Averena ca sammanti,", "They are appeased by peace;"),
      ("esa dhammo sanantano.", "this is an eternal law."),
    ]
  ),
  (
    number: 183,
    paragraph: 598,
    lines: [
      ("Sabbapāpassa akaraṇaṃ,", "Doing no evil,"),
      ("kusalassa upasampadā;", "undertaking the good,"),
      ("Sacittapariyodapanaṃ,", "Purifying one’s mind:"),
      ("etaṃ buddhāna sāsanaṃ.", "this is the teaching of the Buddhas."),
    ]
  ),
  (
    number: 3,
    paragraph: 14,
    lines: [
      ("Akkocchi maṃ avadhi maṃ,", "He insulted me; he struck me;"),
      ("ajini maṃ ahāsi me;", "he defeated me; he robbed me."),
      ("Ye ca taṃ upanayhanti,", "For those who dwell on such resentments,"),
      ("veraṃ tesaṃ na sammati.", "enmity never ceases."),
    ]
  ),
  (
    number: 11,
    paragraph: 40,
    lines: [
      ("Asāre sāramatino,", "Those who deem the worthless as valuable,"),
      ("sāre cāsāradassino;", "and see the valuable as worthless,"),
      ("Te sāraṃ nādhigacchanti,", "they do not attain the valuable,"),
      ("micchāsaṅkappagocarā.", "roaming in the field of wrong thought."),
    ]
  ),
  (
    number: 13,
    paragraph: 46,
    lines: [
      ("Yathā agāraṃ ducchannaṃ,", "Just as rain penetrates"),
      ("vuṭṭhī samativijjhati;", "a poorly thatched house,"),
      ("Evaṃ abhāvitaṃ cittaṃ,", "so lust penetrates"),
      ("rāgo samativijjhati.", "an undeveloped mind."),
    ]
  ),
  (
    number: 15,
    paragraph: 52,
    lines: [
      ("Idha socati pecca socati,", "Here he grieves, after death he grieves;"),
      ("pāpakārī ubhayattha socati;", "the evil-doer grieves in both states."),
      ("So socati so vihaññati,", "He grieves, he is tormented,"),
      ("disvā kammakiliṭṭhamattano.", "having seen his own defiled deeds."),
    ]
  ),
  (
    number: 21,
    paragraph: 73,
    lines: [
      ("Appamādo amatapadaṃ,", "Diligence is the path to the Deathless,"),
      ("pamādo maccuno padaṃ;", "negligence is the path to death;"),
      ("Appamattā na mīyanti,", "The diligent do not die;"),
      ("ye pamattā yathā matā.", "the negligent are as if already dead."),
    ]
  ),
  (
    number: 23,
    paragraph: 79,
    lines: [
      ("Te jhāyino sātatikā,", "Those meditative ones, persistent,"),
      ("niccaṃ daḷhaparakkamā;", "always of steadfast exertion;"),
      ("Phusanti dhīrā nibbānaṃ,", "The wise touch Nibbāna,"),
      ("yogakkhemaṃ anuttaraṃ.", "the unsurpassed security from the bonds."),
    ]
  ),
  (
    number: 24,
    paragraph: 82,
    lines: [
      ("Uṭṭhānavato satīmato,", "For one who is energetic, mindful,"),
      ("sucikammassa nisammakārino;", "pure in action, and careful,"),
      (
        "Saññatassa dhammajīvino,",
        "Restrained, living according to the Dhamma,"
      ),
      ("appamattassa yasobhivaḍḍhati.", "and diligent, fame grows."),
    ]
  ),
  (
    number: 25,
    paragraph: 85,
    lines: [
      ("Uṭṭhānenappamādena,", "Through effort, diligence,"),
      ("saṃyamena damena ca;", "restraint, and self-control,"),
      ("Dīpaṃ kayirātha medhāvī,", "The wise one should make an island"),
      ("yaṃ ogho nābhikīrati.", "that a flood cannot overwhelm."),
    ]
  ),
  (
    number: 34,
    paragraph: 115,
    lines: [
      ("Vārijova thale khitto,", "Like a fish thrown on land"),
      ("okamokataubbhato;", "from its home in the water,"),
      ("Pariphandatidaṃ cittaṃ,", "This mind thrashes"),
      ("māradheyyaṃ pahātave.", "to escape Māra’s realm."),
    ]
  ),
  (
    number: 35,
    paragraph: 118,
    lines: [
      ("Dunniggahassa lahuno,", "Difficult to control, swift,"),
      ("yatthakāmanipātino;", "jumping toward what it desires,"),
      ("Cittassa damatho sādhu,", "Good is the taming of the mind;"),
      ("cittaṃ dantaṃ sukhāvahaṃ.", "the tamed mind brings happiness."),
    ]
  ),
  (
    number: 36,
    paragraph: 121,
    lines: [
      ("Sududdasaṃ sunipuṇaṃ,", "So difficult to perceive, so subtle,"),
      ("yatthakāmanipātinaṃ;", "jumping at what it desires,"),
      ("Cittaṃ rakkhetha medhāvī,", "The wise should guard the mind;"),
      ("cittaṃ guttaṃ sukhāvahaṃ.", "the protected mind brings happiness."),
    ]
  ),
  (
    number: 41,
    paragraph: 136,
    lines: [
      ("Aciraṃ vatayaṃ kāyo,", "Soon indeed,"),
      ("pathaviṃ adhisessati;", "this body will lie on the earth,"),
      ("Chuddho apetaviññāṇo,", "Without consciousness,"),
      ("niratthaṃva kaliṅgaraṃ.", "cast away as a worthless log."),
    ]
  ),
  (
    number: 49,
    paragraph: 162,
    lines: [
      (
        "Yathāpi bhamaro pupphaṃ,",
        "Just as a bee, without harming the flower,"
      ),
      ("vaṇṇagandhamaheṭhayaṃ;", "its color, or its fragrance,"),
      ("Paleti rasamādāya,", "Departs having taken the nectar,"),
      ("evaṃ gāme munī care.", "so should a sage go through a village."),
    ]
  ),
  (
    number: 55,
    paragraph: 180,
    lines: [
      ("Candanaṃ tagaraṃ vāpi,", "Sandalwood, tagara,"),
      ("uppalaṃ atha vassikī;", "or even blue water lilies and jasmine—"),
      ("Etesaṃ gandhajātānaṃ,", "Among these kinds of perfumes,"),
      ("sīlagandho anuttaro.", "the fragrance of virtue is unsurpassed."),
    ]
  ),
  (
    number: 66,
    paragraph: 215,
    lines: [
      ("Caranti bālā dummedhā,", "Thoughtless fools wander,"),
      ("amitteneva attanā;", "acting as their own enemies,"),
      ("Karontā pāpakaṃ kammaṃ,", "Doing evil deeds"),
      ("yaṃ hoti kaṭukapphalaṃ.", "that bear bitter fruit."),
    ]
  ),
  (
    number: 67,
    paragraph: 218,
    lines: [
      ("Na taṃ kammaṃ kataṃ sādhu,", "That deed is not well-done,"),
      ("yaṃ katvā anutappati;", "which one regrets when accomplished,"),
      ("Yassa assumukho rodaṃ,", "Which results in crying"),
      ("vipākaṃ paṭisevati.", "and a tear-streaked face."),
    ]
  ),
  (
    number: 69,
    paragraph: 224,
    lines: [
      ("Madhuvā maññati bālo,", "The fool thinks it honey"),
      ("yāva pāpaṃ na paccati;", "as long as evil has not ripened;"),
      ("Yadā ca paccati pāpaṃ,", "When evil ripens,"),
      ("bālo dukkhaṃ nigacchati.", "the fool suffers."),
    ]
  ),
  (
    number: 77,
    paragraph: 253,
    lines: [
      ("Ovadeyyānusāseyya,", "One should counsel, instruct,"),
      ("asabbhā ca nivāraye;", "and restrain others from base behavior."),
      ("Satañhi so piyo hoti,", "Such a person is dear to the good,"),
      ("asataṃ hoti appiyo.", "but displeasing to the bad."),
    ]
  ),
  (
    number: 78,
    paragraph: 256,
    lines: [
      ("Na bhaje pāpake mitte,", "Do not associate with bad friends;"),
      ("na bhaje purisādhame;", "do not associate with depraved people."),
      ("Bhajetha mitte kalyāṇe,", "Associate with virtuous friends;"),
      ("bhajetha purisuttame.", "associate with the best of people."),
    ]
  ),
  (
    number: 80,
    paragraph: 262,
    lines: [
      ("Udakañhi nayanti nettikā,", "Irrigators guide water,"),
      ("usukārā namayanti tejanaṃ;", "fletchers straighten the shaft."),
      ("Dāruṃ namayanti tacchakā,", "Carpenters bend wood;"),
      ("attānaṃ damayanti paṇḍitā.", "the wise master themselves."),
    ]
  ),
  (
    number: 81,
    paragraph: 265,
    lines: [
      ("Selo yathā ekaghano,", "Just as a solid rock"),
      ("vātena na samīrati;", "is unmoved by the wind,"),
      ("Evaṃ nindāpasaṃsāsu,", "So the wise are unmoved"),
      ("na samiñjanti paṇḍitā.", "by blame or praise."),
    ]
  ),
  (
    number: 82,
    paragraph: 268,
    lines: [
      ("Yathāpi rahado gambhīro,", "Just as a deep lake"),
      ("vippasanno anāvilo;", "is clear and undisturbed,"),
      ("Evaṃ dhammāni sutvāna,", "So the wise become clear,"),
      ("vippasīdanti paṇḍitā.", "having heard the teachings."),
    ]
  ),
  (
    number: 87,
    paragraph: 283,
    lines: [
      ("Kaṇhaṃ dhammaṃ vippahāya,", "Having abandoned the dark state,"),
      ("sukkaṃ bhāvetha paṇḍito;", "the wise one should cultivate the light;"),
      ("Okā anokamāgamma,", "Having come from home to homelessness,"),
      ("viveke yattha dūramaṃ.", "to that solitude so difficult to enjoy."),
    ]
  ),
  (
    number: 91,
    paragraph: 298,
    lines: [
      ("Uyyuñjanti satīmanto,", "Those who are mindful depart;"),
      ("na nikete ramanti te;", "they do not delight in a house."),
      ("Haṃsāva pallalaṃ hitvā,", "Like geese who abandon a pond,"),
      ("okamokaṃ jahanti te.", "they abandon every home."),
    ]
  ),
  (
    number: 98,
    paragraph: 321,
    lines: [
      ("Gāme vā yadi vāraññe,", "Whether in the village or in the forest,"),
      ("ninne vā yadi vā thale;", "in the valley or on high ground,"),
      ("Yattha arahanto viharanti,", "Wherever the arahants dwell,"),
      ("taṃ bhūmirāmaṇeyyakaṃ.", "that is a beautiful land."),
    ]
  ),
  (
    number: 100,
    paragraph: 329,
    lines: [
      ("Sahassamapi ce vācā,", "Better than a thousand"),
      ("anatthapadasaṃhitā;", "vacuous statements,"),
      ("Ekaṃ atthapadaṃ seyyo,", "Is one meaningful word, which,"),
      ("yaṃ sutvā upasammati.", "having been heard, brings peace."),
    ]
  ),
  (
    number: 109,
    paragraph: 358,
    lines: [
      ("Abhivādanasīlissa,", "For one who is respectful,"),
      ("niccaṃ vuḍḍhāpacāyino;", "who constantly reveres the elders,"),
      ("Cattāro dhammā vaḍḍhanti,", "Four things grow:"),
      ("āyu vaṇṇo sukhaṃ balaṃ.", "life, beauty, happiness, and strength."),
    ]
  ),
  (
    number: 110,
    paragraph: 361,
    lines: [
      ("Yo ca vassasataṃ jīve,", "Better than living one hundred years,"),
      ("dussīlo asamāhito;", "immoral and ungrounded,"),
      ("Ekāhaṃ jīvitaṃ seyyo,", "Is living one day,"),
      ("sīlavantassa jhāyino.", "virtuous and absorbed in meditation."),
    ]
  ),
  (
    number: 111,
    paragraph: 364,
    lines: [
      ("Yo ca vassasataṃ jīve,", "Better than living one hundred years,"),
      ("duppañño asamāhito;", "foolish and ungrounded,"),
      ("Ekāhaṃ jīvitaṃ seyyo,", "Is living one day,"),
      ("paññavantassa jhāyino.", "wise and absorbed in meditation."),
    ]
  ),
  (
    number: 112,
    paragraph: 367,
    lines: [
      ("Yo ca vassasataṃ jīve,", "Better than living one hundred years,"),
      ("kusīto hīnavīriyo;", "indolent and slothful,"),
      ("Ekāhaṃ jīvitaṃ seyyo,", "Is living one day"),
      ("vīriyamārabhato daḷhaṃ.", "with steadfast vigor."),
    ]
  ),
  (
    number: 116,
    paragraph: 381,
    lines: [
      ("Abhittharetha kalyāṇe,", "Hasten to do good;"),
      ("pāpā cittaṃ nivāraye;", "restrain the mind from evil."),
      ("Dandhañhi karoto puññaṃ,", "For the mind of one who is slow"),
      ("pāpasmiṃ ramatī mano.", "in doing good delights in evil."),
    ]
  ),
  (
    number: 117,
    paragraph: 384,
    lines: [
      ("Pāpañce puriso kayirā,", "If a man should do evil,"),
      ("na naṃ kayirā punappunaṃ;", "he should not do it again and again;"),
      ("Na tamhi chandaṃ kayirātha,", "he should not cultivate desire for it;"),
      ("dukkho pāpassa uccayo.", "accumulated evil brings suffering."),
    ]
  ),
  (
    number: 118,
    paragraph: 387,
    lines: [
      ("Puññañce puriso kayirā,", "If a man should do good,"),
      ("kayirā naṃ punappunaṃ;", "he should do it again and again;"),
      ("Tamhi chandaṃ kayirātha,", "he should cultivate desire for it;"),
      ("sukho puññassa uccayo.", "accumulated good brings happiness."),
    ]
  ),
  (
    number: 119,
    paragraph: 390,
    lines: [
      ("Pāpopi passati bhadraṃ,", "Even an evildoer sees good fortune"),
      ("yāva pāpaṃ na paccati;", "as long as the evil has not ripened;"),
      ("Yadā ca paccati pāpaṃ,", "but when the evil does ripen,"),
      ("atha pāpo pāpāni passati.", "then the evildoer sees evil."),
    ]
  ),
  (
    number: 120,
    paragraph: 393,
    lines: [
      ("Bhadropi passati pāpaṃ,", "Even a good person sees evil"),
      ("yāva bhadraṃ na paccati;", "as long as the good has not ripened;"),
      ("Yadā ca paccati bhadraṃ,", "but when the good does ripen,"),
      (
        "atha bhadro bhadrāni passati.",
        "then the good person sees good fortune."
      ),
    ]
  ),
  (
    number: 125,
    paragraph: 410,
    lines: [
      (
        "Yo appaduṭṭhassa narassa dussati,",
        "Whoever offends an innocent person,"
      ),
      ("suddhassa posassa anaṅgaṇassa;", "who is pure and without defilement,"),
      ("Tameva bālaṃ pacceti pāpaṃ,", "that evil returns to that very fool,"),
      (
        "sukhumo rajo paṭivātaṃva khitto.",
        "like fine dust thrown against the wind."
      ),
    ]
  ),
  (
    number: 133,
    paragraph: 436,
    lines: [
      ("Māvoca pharusaṃ kañci,", "Do not speak harshly to anyone;"),
      ("vuttā paṭivadeyyu taṃ;", "those spoken to would respond in kind."),
      ("Dukkhā hi sārambhakathā,", "Contentious speech is painful;"),
      ("paṭidaṇḍā phuseyyu taṃ.", "retaliation would befall you."),
    ]
  ),
  (
    number: 134,
    paragraph: 439,
    lines: [
      ("Sace neresi attānaṃ,", "If you are unstirred,"),
      ("kaṃso upahato yathā;", "like a broken gong,"),
      ("Esa pattosi nibbānaṃ,", "You have attained Nibbāna;"),
      ("sārambho te na vijjati.", "no contention exists within you."),
    ]
  ),
  (
    number: 135,
    paragraph: 442,
    lines: [
      ("Yathā daṇḍena gopālo,", "Just as a cowherd drives his cows"),
      ("gāvo pājeti gocaraṃ;", "to pasture with a stick,"),
      ("Evaṃ jarā ca maccu ca,", "So old age and death drive the life"),
      ("āyuṃ pājenti pāṇinaṃ.", "of sentient beings."),
    ]
  ),
  (
    number: 147,
    paragraph: 481,
    lines: [
      ("Passa cittakataṃ bimbaṃ,", "Look at this beautified image,"),
      ("arukāyaṃ samussitaṃ;", "a diseased mass of sores, raised up,"),
      ("Āturaṃ bahusaṅkappaṃ,", "Diseased, with many plans,"),
      ("yassa natthi dhuvaṃ ṭhiti.", "which has no permanence."),
    ]
  ),
  (
    number: 148,
    paragraph: 484,
    lines: [
      ("Parijiṇṇamidaṃ rūpaṃ,", "This body is wasted away,"),
      ("roganīḷaṃ pabhaṅguraṃ;", "a nest of illness, fragile;"),
      ("Bhijjati pūtisandeho,", "This foul mass breaks up,"),
      ("maraṇantañhi jīvitaṃ.", "for truly life ends in death."),
    ]
  ),
  (
    number: 150,
    paragraph: 490,
    lines: [
      ("Aṭṭhīnaṃ nagaraṃ kataṃ,", "It is a city made of bones,"),
      ("maṃsalohitalepanaṃ;", "plastered in flesh and blood,"),
      ("Yattha jarā ca maccu ca,", "Where old age, death, conceit,"),
      ("māno makkho ca ohito.", "and contempt are stored."),
    ]
  ),
  (
    number: 152,
    paragraph: 496,
    lines: [
      ("Appassutāyaṃ puriso,", "He of little learning"),
      ("balibaddhova jīrati;", "grows old like an ox;"),
      ("Maṃsāni tassa vaḍḍhanti,", "His bulk increases,"),
      ("paññā tassa na vaḍḍhati.", "but his wisdom does not."),
    ]
  ),
  (
    number: 153,
    paragraph: 499,
    lines: [
      ("Anekajātisaṃsāraṃ,", "Through many rounds of birth have I run,"),
      ("sandhāvissaṃ anibbisaṃ;", "seeking but not finding,"),
      ("Gahakāraṃ gavesanto,", "The builder of this house;"),
      ("dukkhā jāti punappunaṃ.", "painful is birth, again and again."),
    ]
  ),
  (
    number: 155,
    paragraph: 506,
    lines: [
      ("Acaritvā brahmacariyaṃ,", "Not having lived a spiritual life,"),
      ("aladdhā yobbane dhanaṃ;", "not having obtained wealth in youth,"),
      ("Jiṇṇakoñcāva jhāyanti,", "They brood like old herons"),
      ("khīṇamaccheva pallale.", "in a lake without fish."),
    ]
  ),
  (
    number: 163,
    paragraph: 532,
    lines: [
      ("Sukarāni asādhūni,", "It is easy to do wrong,"),
      ("attano ahitāni ca;", "so harmful to oneself;"),
      ("Yaṃ ve hitañca sādhuñca,", "It is indeed most difficult"),
      ("taṃ ve paramadukkaraṃ.", "to do what is beneficial and good."),
    ]
  ),
  (
    number: 170,
    paragraph: 557,
    lines: [
      ("Yathā pubbuḷakaṃ passe,", "Look upon the world as a bubble;"),
      ("yathā passe marīcikaṃ;", "look upon the world as a mirage;"),
      ("Evaṃ lokaṃ avekkhantaṃ,", "The King of Death does not see one"),
      ("maccurājā na passati.", "who looks upon the world thus."),
    ]
  ),
  (
    number: 171,
    paragraph: 560,
    lines: [
      ("Etha passathimaṃ lokaṃ,", "Come, look at this world"),
      ("cittaṃ rājarathūpamaṃ;", "as an adorned royal chariot;"),
      ("Yattha bālā visīdanti,", "Where fools sink down,"),
      ("natthi saṅgo vijānataṃ.", "the discriminating have no attachment."),
    ]
  ),
  (
    number: 172,
    paragraph: 563,
    lines: [
      ("Yo ca pubbe pamajjitvā,", "The one who was previously negligent,"),
      ("pacchā so nappamajjati;", "but later does not grow negligent;"),
      ("Somaṃ lokaṃ pabhāseti,", "Illumines this world,"),
      ("abbhā muttova candimā.", "like the moon released from clouds."),
    ]
  ),
  (
    number: 173,
    paragraph: 566,
    lines: [
      ("Yassa pāpaṃ kataṃ kammaṃ,", "The one whose evil action"),
      ("kusalena pidhīyati;", "is covered by wholesomeness;"),
      ("Somaṃ lokaṃ pabhāseti,", "Illumines this world,"),
      ("abbhā muttova candimā.", "like the moon released from clouds."),
    ]
  ),
  (
    number: 174,
    paragraph: 569,
    lines: [
      ("Andhabhūto ayaṃ loko,", "Blind is this world;"),
      ("tanukettha vipassati;", "few see clearly here;"),
      ("Sakuṇo jālamuttova,", "Like a bird released from a snare,"),
      ("appo saggāya gacchati.", "few go to heaven."),
    ]
  ),
  (
    number: 175,
    paragraph: 572,
    lines: [
      ("Haṃsādiccapathe yanti,", "Geese travel by the path of the sun;"),
      ("ākāse yanti iddhiyā;", "they go through the sky by marvelous power;"),
      ("Nīyanti dhīrā lokamhā,", "The wise are led from the world,"),
      ("jetvā māraṃ savāhiniṃ.", "having vanquished Māra and his mount."),
    ]
  ),
  (
    number: 181,
    paragraph: 592,
    lines: [
      ("Ye jhānapasutā dhīrā,", "The wise, intent on meditation,"),
      ("nekkhammūpasame ratā;", "delighting in renunciation and calm,"),
      ("Devāpi tesaṃ pihayanti,", "Even the gods envy them,"),
      ("sambuddhānaṃ satīmataṃ.", "the mindful and fully awakened ones."),
    ]
  ),
  (
    number: 184,
    paragraph: 601,
    lines: [
      (
        "Khantī paramaṃ tapo titikkhā,",
        "Forbearance is the highest asceticism;"
      ),
      (
        "nibbānaṃ paramaṃ vadanti buddhā;",
        "the Buddhas teach that Nibbāna is supreme."
      ),
      (
        "Na hi pabbajito parūpaghātī,",
        "One who hurts another is no renunciant;"
      ),
      (
        "na samaṇo hoti paraṃ viheṭhayanto.",
        "one who harms another is no recluse."
      ),
    ]
  ),
  (
    number: 193,
    paragraph: 629,
    lines: [
      ("Dullabho purisājañño,", "A remarkable man is rare to find;"),
      ("na so sabbattha jāyati;", "he is not born everywhere."),
      ("Yattha so jāyati dhīro,", "Where such a wise one is born,"),
      ("taṃ kulaṃ sukhamedhati.", "that family happily flourishes."),
    ]
  ),
  (
    number: 197,
    paragraph: 643,
    lines: [
      ("Susukhaṃ vata jīvāma,", "So very happily we live,"),
      ("verinesu averino;", "without hostility among the hostile;"),
      ("Verinesu manussesu,", "Among the hostile,"),
      ("viharāma averino.", "we dwell without hostility."),
    ]
  ),
  (
    number: 198,
    paragraph: 646,
    lines: [
      ("Susukhaṃ vata jīvāma,", "So very happily we live,"),
      ("āturesu anāturā;", "healthy among the ill;"),
      ("Āturesu manussesu,", "Among the ill,"),
      ("viharāma anāturā.", "we dwell in health."),
    ]
  ),
  (
    number: 199,
    paragraph: 649,
    lines: [
      ("Susukhaṃ vata jīvāma,", "So very happily we live,"),
      ("ussukesu anussukā;", "without longing among those with longing;"),
      ("Ussukesu manassesu,", "Among those with longing,"),
      ("viharāma anussukā.", "we dwell without longing."),
    ]
  ),
  (
    number: 200,
    paragraph: 652,
    lines: [
      ("Susukhaṃ vata jīvāma,", "So very happily we live,"),
      ("yesaṃ no natthi kiñcanaṃ;", "we who have nothing;"),
      ("Pītibhakkhā bhavissāma,", "We will feed on rapture,"),
      ("devā ābhassarā yathā.", "like the gods of streaming radiance."),
    ]
  ),
  (
    number: 201,
    paragraph: 655,
    lines: [
      ("Jayaṃ veraṃ pasavati,", "Conquest gives birth to enmity;"),
      ("dukkhaṃ seti parājito;", "the defeated lie in suffering."),
      ("Upasanto sukhaṃ seti,", "The calm one rests at ease,"),
      ("hitvā jayaparājayaṃ.", "having abandoned conquest and defeat."),
    ]
  ),
  (
    number: 202,
    paragraph: 658,
    lines: [
      ("Natthi rāgasamo aggi,", "There is no fire like passion;"),
      ("natthi dosasamo kali;", "there is no fault like ill will;"),
      (
        "Natthi khandhasamā dukkhā,",
        "There is no suffering like the aggregates;"
      ),
      ("natthi santiparaṃ sukhaṃ.", "there is no happiness higher than peace."),
    ]
  ),
  (
    number: 204,
    paragraph: 664,
    lines: [
      ("Ārogyaparamā lābhā,", "Health is the finest possession;"),
      ("santuṭṭhiparamaṃ dhanaṃ;", "contentment is the greatest money;"),
      ("Vissāsaparamā ñāti,", "Trust is the best of relatives;"),
      ("nibbānaṃ paramaṃ sukhaṃ.", "Nibbāna is the supreme happiness."),
    ]
  ),
  (
    number: 205,
    paragraph: 667,
    lines: [
      ("Pavivekarasaṃ pitvā,", "Having drunk the nectar of solitude"),
      ("rasaṃ upasamassa ca;", "and the nectar of tranquility,"),
      ("Niddaro hoti nippāpo,", "One becomes free of fear and free of evil,"),
      ("dhammapītirasaṃ pivaṃ.", "drinking the nectar of Dhamma delight."),
    ]
  ),
  (
    number: 206,
    paragraph: 670,
    lines: [
      ("Sāhu dassanamariyānaṃ,", "Seeing the noble ones is good;"),
      ("sannivāso sadā sukho;", "their company is always pleasant."),
      ("Adassanena bālānaṃ,", "By not seeing fools,"),
      ("niccameva sukhī siyā.", "one would be happy always."),
    ]
  ),
  (
    number: 219,
    paragraph: 713,
    lines: [
      ("Cirappavāsiṃ purisaṃ,", "When a man has been long away"),
      ("dūrato sotthimāgataṃ;", "and returns safely from afar,"),
      ("Ñātimittā suhajjā ca,", "Relatives, friends,"),
      ("abhinandanti āgataṃ.", "and well-wishers delight in his arrival."),
    ]
  ),
  (
    number: 223,
    paragraph: 727,
    lines: [
      ("Akkodhena jine kodhaṃ,", "Conquer anger with conciliation,"),
      ("asādhuṃ sādhunā jine;", "evil with good,"),
      ("Jine kadariyaṃ dānena,", "Conquer stinginess with a gift,"),
      ("saccenālikavādinaṃ.", "and a liar with the truth."),
    ]
  ),
  (
    number: 224,
    paragraph: 730,
    lines: [
      ("Saccaṃ bhaṇe na kujjheyya,", "Speak the truth, have no anger,"),
      ("dajjā appampi yācito;", "give even if slightly when asked;"),
      ("Etehi tīhi ṭhānehi,", "By these three cases,"),
      ("gacche devāna santike.", "one would enter the presence of the gods."),
    ]
  ),
  (
    number: 225,
    paragraph: 733,
    lines: [
      ("Ahiṃsakā ye munayo,", "The harmless sages,"),
      ("niccaṃ kāyena saṃvutā;", "always restrained in body,"),
      ("Te yanti accutaṃ ṭhānaṃ,", "Go to the unmoving state,"),
      ("yattha gantvā na socare.", "where they grieve no more."),
    ]
  ),
  (
    number: 226,
    paragraph: 736,
    lines: [
      ("Sadā jāgaramānānaṃ,", "For those who are always awake,"),
      ("ahorattānusikkhinaṃ;", "learning day and night,"),
      ("Nibbānaṃ adhimuttānaṃ,", "Intent on Nibbāna,"),
      ("atthaṃ gacchanti āsavā.", "the taints disappear."),
    ]
  ),
  (
    number: 228,
    paragraph: 743,
    lines: [
      ("Na cāhu na ca bhavissati,", "There was not, and there will not be,"),
      ("na cetarahi vijjati;", "nor is there now,"),
      ("Ekantaṃ nindito poso,", "A person who is wholly criticized"),
      ("ekantaṃ vā pasaṃsito.", "or wholly praised."),
    ]
  ),
  (
    number: 231,
    paragraph: 752,
    lines: [
      ("Kāyappakopaṃ rakkheyya,", "Guard yourself from bodily agitation,"),
      ("kāyena saṃvuto siyā;", "be restrained in body;"),
      ("Kāyaduccaritaṃ hitvā,", "Having abandoned bodily misconduct,"),
      ("kāyena sucaritaṃ care.", "act with good conduct in body."),
    ]
  ),
  (
    number: 232,
    paragraph: 755,
    lines: [
      ("Vacīpakopaṃ rakkheyya,", "Guard yourself from verbal agitation,"),
      ("vācāya saṃvuto siyā;", "be restrained in speech;"),
      ("Vacīduccaritaṃ hitvā,", "Having abandoned verbal misconduct,"),
      ("vācāya sucaritaṃ care.", "act with good conduct in speech."),
    ]
  ),
  (
    number: 233,
    paragraph: 758,
    lines: [
      ("Manopakopaṃ rakkheyya,", "Guard yourself from mental agitation,"),
      ("manasā saṃvuto siyā;", "be restrained in mind;"),
      ("Manoduccaritaṃ hitvā,", "Having abandoned mental misconduct,"),
      ("manasā sucaritaṃ care.", "act with good conduct in mind."),
    ]
  ),
  (
    number: 237,
    paragraph: 772,
    lines: [
      ("Upanītavayo ca dānisi,", "And now, with life almost finished,"),
      (
        "sampayātosi yamassa santike;",
        "You have entered into Yama’s presence."
      ),
      ("Vāso te natthi antarā,", "There is no place to rest in between;"),
      (
        "pātheyyampi ca te na vijjati.",
        "There are no provisions for the journey."
      ),
    ]
  ),
  (
    number: 241,
    paragraph: 784,
    lines: [
      ("Asajjhāyamalā mantā,", "Non-recitation is the stain of hymns;"),
      ("anuṭṭhānamalā gharā;", "lack of upkeep is the stain of houses;"),
      ("Malaṃ vaṇṇassa kosajjaṃ,", "Laziness is the stain of beauty;"),
      ("pamādo rakkhato malaṃ.", "negligence is the stain of a guard."),
    ]
  ),
  (
    number: 251,
    paragraph: 815,
    lines: [
      ("Natthi rāgasamo aggi,", "There is no fire like passion;"),
      ("natthi dosasamo gaho;", "there is no fetter like ill will;"),
      ("Natthi mohasamaṃ jālaṃ,", "There is no snare like delusion;"),
      ("natthi taṇhāsamā nadī.", "there is no river like craving."),
    ]
  ),
  (
    number: 254,
    paragraph: 825,
    lines: [
      ("Ākāseva padaṃ natthi,", "There are no tracks in the sky;"),
      ("samaṇo natthi bāhire;", "the renunciant is not outside;"),
      ("Papañcābhiratā pajā,", "People delight in impediments;"),
      ("nippapañcā tathāgatā.", "the Tathāgatas are without impediments."),
    ]
  ),
  (
    number: 266,
    paragraph: 864,
    lines: [
      ("Na tena bhikkhu so hoti,", "One is not a bhikkhu just"),
      ("yāvatā bhikkhate pare;", "by begging from others;"),
      ("Vissaṃ dhammaṃ samādāya,", "By undertaking a foul tradition,"),
      ("bhikkhu hoti na tāvatā.", "one is not yet a bhikkhu."),
    ]
  ),
  (
    number: 286,
    paragraph: 927,
    lines: [
      ("Idha vassaṃ vasissāmi,", "“Here I will live during the rains,"),
      ("idha hemantagimhisu;", "here in winter and summer,”"),
      ("Iti bālo vicinteti,", "Thus the fool thinks;"),
      ("antarāyaṃ na bujjhati.", "he does not recognize the interruption."),
    ]
  ),
  (
    number: 287,
    paragraph: 930,
    lines: [
      ("Taṃ puttapasusammattaṃ,", "That man with a mind clinging"),
      ("byāsattamanasaṃ naraṃ;", "to sons and cattle,"),
      ("Suttaṃ gāmaṃ mahoghova,", "Death carries away,"),
      ("maccu ādāya gacchati.", "like a great flood a sleeping village."),
    ]
  ),
  (
    number: 288,
    paragraph: 933,
    lines: [
      ("Na santi puttā tāṇāya,", "There are no sons for protection,"),
      ("na pitā nāpi bandhavā;", "nor father, nor even relatives;"),
      ("Antakenādhipannassa,", "For one seized by the Ender,"),
      ("natthi ñātīsu tāṇatā.", "there is no protection in kin."),
    ]
  ),
  (
    number: 300,
    paragraph: 972,
    lines: [
      ("Suppabuddhaṃ pabujjhanti,", "The disciples of Gotama"),
      ("sadā gotamasāvakā;", "always awaken well-awake,"),
      ("Yesaṃ divā ca ratto ca,", "Whose mind day and night delights"),
      ("ahiṃsāya rato mano.", "in non-violence."),
    ]
  ),
  (
    number: 301,
    paragraph: 975,
    lines: [
      ("Suppabuddhaṃ pabujjhanti,", "The disciples of Gotama"),
      ("sadā gotamasāvakā;", "always awaken well-awake,"),
      ("Yesaṃ divā ca ratto ca,", "Whose mind day and night"),
      ("bhāvanāya rato mano.", "delights in development."),
    ]
  ),
  (
    number: 304,
    paragraph: 985,
    lines: [
      ("Dūre santo pakāsenti,", "The good are revealed from afar,"),
      ("himavantova pabbato;", "like the Himalayas."),
      ("Asantettha na dissanti,", "The bad are unseen here,"),
      ("rattiṃ khittā yathā sarā.", "like arrows shot in the night."),
    ]
  ),
  (
    number: 311,
    paragraph: 1008,
    lines: [
      ("Kuso yathā duggahito,", "Just as kusa grass,"),
      ("hatthamevānukantati;", "if wrongly grasped, cuts the hand,"),
      ("Sāmaññaṃ dupparāmaṭṭhaṃ,", "So the spiritual life,"),
      ("nirayāyupakaḍḍhati.", "if wrongly handled, drags one to hell."),
    ]
  ),
  (
    number: 312,
    paragraph: 1011,
    lines: [
      ("Yaṃ kiñci sithilaṃ kammaṃ,", "Any action that is lax,"),
      ("saṃkiliṭṭhañca yaṃ vataṃ;", "and any observance that is impure,"),
      ("Saṅkassaraṃ brahmacariyaṃ,", "A dubious spiritual life—this"),
      ("na taṃ hoti mahapphalaṃ.", "is not very fruitful."),
    ]
  ),
  (
    number: 313,
    paragraph: 1014,
    lines: [
      ("Kayirā ce kayirāthenaṃ,", "If one should do something,"),
      ("daḷhamenaṃ parakkame;", "one should do it firmly;"),
      ("Sithilo hi paribbājo,", "For a lax spiritual life"),
      ("bhiyyo ākirate rajaṃ.", "only scatters more dust."),
    ]
  ),
  (
    number: 314,
    paragraph: 1017,
    lines: [
      ("Akataṃ dukkaṭaṃ seyyo,", "An evil action is better not done;"),
      ("pacchā tappati dukkaṭaṃ;", "an evil action torments one later."),
      ("Katañca sukataṃ seyyo,", "A good action is better done, which,"),
      ("yaṃ katvā nānutappati.", "when done, does not cause regret."),
    ]
  ),
  (
    number: 316,
    paragraph: 1024,
    lines: [
      ("Alajjitāye lajjanti,", "They are ashamed of what is not shameful,"),
      ("lajjitāye na lajjare;", "and are not ashamed of what is shameful;"),
      ("Micchādiṭṭhisamādānā,", "Beings who undertake wrong view"),
      ("sattā gacchanti duggatiṃ.", "go to a bad destination."),
    ]
  ),
  (
    number: 317,
    paragraph: 1027,
    lines: [
      ("Abhaye bhayadassino,", "Seeing fear in the fearless,"),
      ("bhaye cābhayadassino;", "and seeing no fear in the fearful,"),
      ("Micchādiṭṭhisamādānā,", "Beings who undertake wrong view"),
      ("sattā gacchanti duggatiṃ.", "go to a bad destination."),
    ]
  ),
  (
    number: 318,
    paragraph: 1030,
    lines: [
      ("Avajje vajjamatino,", "Imagining fault in the faultless,"),
      ("vajje cāvajjadassino;", "and seeing no fault in the faulty,"),
      ("Micchādiṭṭhisamādānā,", "Beings who undertake wrong view"),
      ("sattā gacchanti duggatiṃ.", "go to a bad destination."),
    ]
  ),
  (
    number: 324,
    paragraph: 1050,
    lines: [
      ("Dhanapālo nāma kuñjaro,", "A tusker named Dhanapālaka,"),
      ("kaṭukabhedano dunnivārayo;", "rutting and difficult to restrain,"),
      ("Baddho kabaḷaṃ na bhuñjati,", "Bound, does not eat a morsel;"),
      (
        "sumarati nāgavanassa kuñjaro.",
        "the tusker longs for the elephant grove."
      ),
    ]
  ),
  (
    number: 327,
    paragraph: 1059,
    lines: [
      ("Appamādaratā hotha,", "Be devoted to vigilance;"),
      ("sacittamanurakkhatha;", "guard your mind."),
      ("Duggā uddharathattānaṃ,", "Raise yourself from the bad path,"),
      ("paṅke sannova kuñjaro.", "like a tusker sunk in mud."),
    ]
  ),
  (
    number: 330,
    paragraph: 1068,
    lines: [
      ("Ekassa caritaṃ seyyo,", "It is better to travel alone;"),
      ("natthi bāle sahāyatā;", "there is no companionship with a fool."),
      (
        "Eko care na ca pāpāni kayirā,",
        "Go alone, and do no wrong, wanting little,"
      ),
      (
        "appossukko mātaṅgaraññeva nāgo.",
        "like the elephant in the Mātaṅga forest."
      ),
    ]
  ),
  (
    number: 340,
    paragraph: 1101,
    lines: [
      ("Savanti sabbadhi sotā,", "Streams flow everywhere; the creeper,"),
      ("latā uppajja tiṭṭhati;", "having sprung up, establishes itself."),
      ("Tañca disvā lataṃ jātaṃ,", "Seeing that the creeper has emerged,"),
      ("mūlaṃ paññāya chindatha.", "use wisdom to cut it off at the root."),
    ]
  ),
  (
    number: 360,
    paragraph: 1166,
    lines: [
      ("Cakkhunā saṃvaro sādhu,", "Restraint of the eye is good."),
      ("sādhu sotena saṃvaro;", "Good is restraint of the ear."),
      ("Ghānena saṃvaro sādhu,", "Restraint of the nose is good."),
      ("sādhu jivhāya saṃvaro.", "Good is restraint of the tongue."),
    ]
  ),
  (
    number: 369,
    paragraph: 1194,
    lines: [
      ("Siñca bhikkhu imaṃ nāvaṃ,", "O monk, bail out this boat! Emptied,"),
      ("sittā te lahumessati;", "it will go quickly for you."),
      ("Chetvā rāgañca dosañca,", "Having cut off passion and ill will,"),
      ("tato nibbānamehisi.", "you will go to Nibbāna."),
    ]
  ),
  (
    number: 375,
    paragraph: 1212,
    lines: [
      ("Tatrāyamādi bhavati,", "For the wise monk here,"),
      ("idha paññassa bhikkhuno;", "this is the beginning:"),
      ("Indriyagutti santuṭṭhi,", "Guarding one’s senses, contentment,"),
      ("pātimokkhe ca saṃvaro.", "and restraint by the monastic precepts."),
    ]
  ),
  (
    number: 377,
    paragraph: 1219,
    lines: [
      ("Vassikā viya pupphāni,", "Just as the jasmine sheds"),
      ("maddavāni pamuñcati;", "its withered flowers,"),
      ("Evaṃ rāgañca dosañca,", "So, O monks,"),
      ("vippamuñcetha bhikkhavo.", "you should shed passion and ill will."),
    ]
  ),
  (
    number: 379,
    paragraph: 1225,
    lines: [
      ("Attanā codayattānaṃ,", "You yourself ought to exhort yourself;"),
      ("paṭimaṃsetha attanā;", "you yourself ought to scrutinize yourself."),
      ("So attagutto satimā,", "Self-guarded and mindful,"),
      ("sukhaṃ bhikkhu vihāhisi.", "O monk, you will dwell happily."),
    ]
  ),
  (
    number: 391,
    paragraph: 1265,
    lines: [
      ("Yassa kāyena vācāya,", "The one who does no wrong"),
      ("manasā natthi dukkaṭaṃ;", "in body, speech, and mind,"),
      ("Saṃvutaṃ tīhi ṭhānehi,", "Who is restrained in these three ways:"),
      ("tamahaṃ brūmi brāhmaṇaṃ.", "that one I proclaim a brahmin."),
    ]
  ),
  (
    number: 397,
    paragraph: 1284,
    lines: [
      ("Sabbasaṃyojanaṃ chetvā,", "The one who has cut off every fetter,"),
      ("yo ve na paritassati;", "who indeed trembles not;"),
      ("Saṅgātigaṃ visaṃyuttaṃ,", "Who has overcome clinging and is unbound:"),
      ("tamahaṃ brūmi brāhmaṇaṃ.", "that one I proclaim a brahmin."),
    ]
  ),
  (
    number: 404,
    paragraph: 1305,
    lines: [
      ("Asaṃsaṭṭhaṃ gahaṭṭhehi,", "The one who is not given to society"),
      ("anāgārehi cūbhayaṃ;", "with householders or monks,"),
      ("Anokasārimappicchaṃ,", "Who is homeless and wants little:"),
      ("tamahaṃ brūmi brāhmaṇaṃ.", "that one I proclaim a brahmin."),
    ]
  ),
  (
    number: 406,
    paragraph: 1311,
    lines: [
      ("Aviruddhaṃ viruddhesu,", "The one unhindered among the obstructed,"),
      ("attadaṇḍesu nibbutaṃ;", "cool among those who take up the rod,"),
      ("Sādānesu anādānaṃ,", "Free from clinging among the attached:"),
      ("tamahaṃ brūmi brāhmaṇaṃ.", "that one I proclaim a brahmin."),
    ]
  ),
  (
    number: 408,
    paragraph: 1317,
    lines: [
      ("Akakkasaṃ viññāpaniṃ,", "The one who would utter words"),
      ("giraṃ saccamudīraye;", "that are true, instructive, and gentle,"),
      ("Yāya nābhisaje kañci,", "Words that would anger no one:"),
      ("tamahaṃ brūmi brāhmaṇaṃ.", "that one I proclaim a brahmin."),
    ]
  ),
  (
    number: 416,
    paragraph: 1342,
    lines: [
      ("Yodha taṇhaṃ pahantvāna,", "The one who, having renounced craving,"),
      ("anāgāro paribbaje;", "would wander about homeless,"),
      ("Taṇhābhavaparikkhīṇaṃ,", "His craving and becoming exhausted:"),
      ("tamahaṃ brūmi brāhmaṇaṃ.", "that one I proclaim a brahmin."),
    ]
  ),
];

// Persist only verse numbers so a new tab or a restart continues the shuffle.
Reflection drawReflection(SharedPreferences prefs) {
  const key = 'reader.reflections.remaining';
  final saved = prefs.getStringList(key);
  final byNumber = {for (final v in reflections) v.number.toString(): v};
  final remaining = saved?.where(byNumber.containsKey).toList() ??
      [
        ...byNumber.keys.take(2),
        ...(byNumber.keys.skip(2).toList()..shuffle())
      ];
  if (remaining.isEmpty) remaining.addAll(byNumber.keys);
  final next = remaining.removeAt(0);
  if (remaining.isEmpty) {
    remaining.addAll(byNumber.keys);
    remaining.shuffle();
    if (remaining.first == next) remaining.add(remaining.removeAt(0));
  }
  prefs.setStringList(key, remaining);
  return byNumber[next]!;
}
