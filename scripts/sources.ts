export type Club = { id: string; wiki: string; name: string; big?: 1; qid?: string };
const c = (id: string, wiki: string, name: string, big?: 1): Club => ({ id, wiki, name, big });

/** `big` clubs feed the Classic deck; the rest only appear in Deep Cuts. */
export const CLUBS: Club[] = [
  c('ars', 'Arsenal F.C.', 'Arsenal', 1), c('che', 'Chelsea F.C.', 'Chelsea', 1), c('liv', 'Liverpool F.C.', 'Liverpool', 1),
  c('mun', 'Manchester United F.C.', 'Manchester United', 1), c('mci', 'Manchester City F.C.', 'Manchester City', 1), c('tot', 'Tottenham Hotspur F.C.', 'Tottenham', 1),
  c('eve', 'Everton F.C.', 'Everton'), c('new', 'Newcastle United F.C.', 'Newcastle United'), c('avl', 'Aston Villa F.C.', 'Aston Villa'),
  c('whu', 'West Ham United F.C.', 'West Ham'), c('lei', 'Leicester City F.C.', 'Leicester City'), c('lee', 'Leeds United F.C.', 'Leeds United'),
  c('sou', 'Southampton F.C.', 'Southampton'), c('ful', 'Fulham F.C.', 'Fulham'), c('bla', 'Blackburn Rovers F.C.', 'Blackburn Rovers'),
  c('rma', 'Real Madrid CF', 'Real Madrid', 1), c('bar', 'FC Barcelona', 'Barcelona', 1), c('atm', 'Atlético Madrid', 'Atlético Madrid', 1),
  c('sev', 'Sevilla FC', 'Sevilla'), c('val', 'Valencia CF', 'Valencia'), c('vil', 'Villarreal CF', 'Villarreal'),
  c('juv', 'Juventus FC', 'Juventus', 1), c('mil', 'AC Milan', 'AC Milan', 1), c('int', 'Inter Milan', 'Inter Milan', 1),
  c('rom', 'AS Roma', 'Roma'), c('nap', 'SSC Napoli', 'Napoli'), c('laz', 'SS Lazio', 'Lazio'), c('fio', 'ACF Fiorentina', 'Fiorentina'), c('par', 'Parma Calcio 1913', 'Parma'),
  c('bay', 'FC Bayern Munich', 'Bayern Munich', 1), c('bvb', 'Borussia Dortmund', 'Borussia Dortmund', 1), c('b04', 'Bayer 04 Leverkusen', 'Bayer Leverkusen'), c('s04', 'FC Schalke 04', 'Schalke 04'), c('wob', 'VfL Wolfsburg', 'Wolfsburg'),
  c('psg', 'Paris Saint-Germain FC', 'PSG', 1), c('om', 'Olympique de Marseille', 'Marseille'), c('ol', 'Olympique Lyonnais', 'Lyon'), c('asm', 'AS Monaco FC', 'Monaco'), c('losc', 'Lille OSC', 'Lille'),
  c('aja', 'AFC Ajax', 'Ajax'), c('psv', 'PSV Eindhoven', 'PSV'), c('fey', 'Feyenoord', 'Feyenoord'),
  c('por', 'FC Porto', 'Porto'), c('ben', 'S.L. Benfica', 'Benfica'), c('spo', 'Sporting CP', 'Sporting CP'),
  c('cel', 'Celtic F.C.', 'Celtic'), c('ran', 'Rangers F.C.', 'Rangers'), c('gal', 'Galatasaray S.K. (football)', 'Galatasaray'), c('fen', 'Fenerbahçe S.K. (football)', 'Fenerbahçe'), c('bes', 'Beşiktaş J.K.', 'Beşiktaş'),
  { ...c('nas', 'Al-Nassr', 'Al Nassr'), qid: 'Q482764' }, c('hil', 'Al Hilal SFC', 'Al Hilal'), c('mia', 'Inter Miami CF', 'Inter Miami'), c('lag', 'LA Galaxy', 'LA Galaxy'),
  c('boc', 'Boca Juniors', 'Boca Juniors'), c('riv', 'Club Atlético River Plate', 'River Plate'), c('san', 'Santos FC', 'Santos'), c('fla', 'CR Flamengo', 'Flamengo'),
  c('ahl', 'Al Ahly SC', 'Al Ahly'), c('zam', 'Zamalek SC', 'Zamalek'),
];

const n = (id: string, name: string, adj: string, wiki = `${name} national football team`) => ({ id, name, adj, wiki });
export const NATIONS = [
  n('eng', 'England', 'English'), n('fra', 'France', 'French'), n('ger', 'Germany', 'German'), n('esp', 'Spain', 'Spanish'), n('ita', 'Italy', 'Italian'),
  n('ned', 'Netherlands', 'Dutch'), n('ptg', 'Portugal', 'Portuguese'), n('bel', 'Belgium', 'Belgian'), n('cro', 'Croatia', 'Croatian'), n('bra', 'Brazil', 'Brazilian'),
  n('arg', 'Argentina', 'Argentine'), n('uru', 'Uruguay', 'Uruguayan'), n('col', 'Colombia', 'Colombian'), n('chi', 'Chile', 'Chilean'), n('mex', 'Mexico', 'Mexican'),
  n('usa', 'United States', 'American', "United States men's national soccer team"), n('egy', 'Egypt', 'Egyptian'), n('sen', 'Senegal', 'Senegalese'), n('nga', 'Nigeria', 'Nigerian'),
  n('civ', 'Ivory Coast', 'Ivorian'), n('gha', 'Ghana', 'Ghanaian'), n('cmr', 'Cameroon', 'Cameroonian'), n('mar', 'Morocco', 'Moroccan'), n('alg', 'Algeria', 'Algerian'),
  n('jpn', 'Japan', 'Japanese'), n('kor', 'South Korea', 'South Korean'), n('sco', 'Scotland', 'Scottish'), n('wal', 'Wales', 'Welsh'), n('irl', 'Republic of Ireland', 'Irish'),
  n('pol', 'Poland', 'Polish'), n('srb', 'Serbia', 'Serbian'), n('tur', 'Turkey', 'Turkish'), { ...n('swe', 'Sweden', 'Swedish'), qid: 'Q160826' }, n('den', 'Denmark', 'Danish'), n('nor', 'Norway', 'Norwegian'), n('sui', 'Switzerland', 'Swiss'),
];

export const TOURNAMENTS = [1998, 2002, 2006, 2010, 2014, 2018].map((y) => ({ id: `wc${y}`, wiki: `${y} FIFA World Cup`, year: y }));

export const AWARDS = [
  { id: 'ballon', wiki: "Ballon d'Or" }, { id: 'goldenshoe', wiki: 'European Golden Shoe' }, { id: 'goldenboy', wiki: 'Golden Boy (award)' },
  { id: 'plboot', wiki: 'Premier League Golden Boot' }, { id: 'pfa', wiki: "PFA Players' Player of the Year" }, { id: 'fwa', wiki: 'FWA Footballer of the Year' },
  { id: 'afoty', wiki: 'African Footballer of the Year' }, { id: 'yashin', wiki: 'Yashin Trophy' }, { id: 'puskas', wiki: 'FIFA Puskás Award' }, { id: 'pichichi', wiki: 'Pichichi Trophy' }, { id: 'capo', wiki: 'Capocannoniere' },
];

export const JOURNEYMEN = `Zlatan Ibrahimović|Cristiano Ronaldo|Nicolas Anelka|Robbie Keane|Samuel Eto'o|David Beckham|Romelu Lukaku|Álvaro Morata|Philippe Coutinho|Radamel Falcao|Edinson Cavani|Ronaldo (Brazilian footballer)|Ronaldinho|Rivaldo|Romário|Clarence Seedorf|Hernán Crespo|Christian Vieri|Didier Drogba|Peter Crouch|Craig Bellamy|Emmanuel Adebayor|Carlos Tevez|Ángel Di María|Mario Balotelli|Fernando Torres|Robin van Persie|Arjen Robben|Wesley Sneijder|Luis Suárez|Neymar|Gonzalo Higuaín|Mohamed Salah|Pierre-Emerick Aubameyang|Alexis Sánchez|Mesut Özil|Cesc Fàbregas|Kevin-Prince Boateng|Paul Pogba|Dani Alves|James Rodríguez|Andriy Shevchenko|Juan Sebastián Verón|Gabriel Batistuta|Diego Maradona|Johan Cruyff|George Weah|Andrea Pirlo|Gianluigi Buffon|Petr Čech|Jermain Defoe|Danny Ings|Olivier Giroud|Henrikh Mkhitaryan|Xherdan Shaqiri|Memphis Depay|João Félix|Antoine Griezmann|Achraf Hakimi|Erling Haaland|Ousmane Dembélé|Riyad Mahrez|Sadio Mané|N'Golo Kanté|Raheem Sterling|Jadon Sancho|Kieran Trippier|Marko Arnautović|Dimitri Payet|Yaya Touré|Michael Owen|Teddy Sheringham|Paul Gascoigne|Andy Cole|Louis Saha|Jay-Jay Okocha|Nwankwo Kanu|El Hadji Diouf|Mido (footballer)|Ahmed Hossam|Mohamed Elneny|Edgar Davids|Patrick Kluivert|Ruud Gullit|Claude Makélélé|Luís Figo|Deco|Ricardo Quaresma|Roberto Carlos|Kaká|Adriano (footballer, born February 1982)|Alexandre Pato|Diego Forlán|Fernando Llorente`.split('|').filter((x) => x !== 'Ahmed Hossam');

// ---------------------------------------------------------------- second wave (scripts/fetch-more.ts)
export const MORE_CLUBS: Club[] = [
  c('bha', 'Brighton & Hove Albion F.C.', 'Brighton'), c('cry', 'Crystal Palace F.C.', 'Crystal Palace'), c('wol', 'Wolverhampton Wanderers F.C.', 'Wolves'), c('nfo', 'Nottingham Forest F.C.', 'Nottingham Forest'),
  c('stk', 'Stoke City F.C.', 'Stoke City'), c('sun', 'Sunderland A.F.C.', 'Sunderland'), c('wba', 'West Bromwich Albion F.C.', 'West Brom'), c('mid', 'Middlesbrough F.C.', 'Middlesbrough'), c('bol', 'Bolton Wanderers F.C.', 'Bolton Wanderers'),
  c('ath', 'Athletic Bilbao', 'Athletic Bilbao'), c('rso', 'Real Sociedad', 'Real Sociedad'), c('bet', 'Real Betis', 'Real Betis'), { ...c('dep', 'Deportivo de La Coruña', 'Deportivo La Coruña'), qid: 'Q8760' }, c('esy', 'RCD Espanyol', 'Espanyol'), c('clt', 'RC Celta de Vigo', 'Celta Vigo'),
  c('ata', 'Atalanta BC', 'Atalanta'), c('bfc', 'Bologna FC 1909', 'Bologna'), c('tor', 'Torino FC', 'Torino'), c('sam', 'UC Sampdoria', 'Sampdoria'), c('udi', 'Udinese Calcio', 'Udinese'), c('gen', 'Genoa CFC', 'Genoa'),
  c('svw', 'SV Werder Bremen', 'Werder Bremen'), c('vfb', 'VfB Stuttgart', 'Stuttgart'), c('bmg', 'Borussia Mönchengladbach', 'Borussia Mönchengladbach'), c('hsv', 'Hamburger SV', 'Hamburg'), c('rbl', 'RB Leipzig', 'RB Leipzig'), c('sge', 'Eintracht Frankfurt', 'Eintracht Frankfurt'),
  c('ogc', 'OGC Nice', 'Nice'), c('srn', 'Stade Rennais FC', 'Rennes'), c('fgb', 'FC Girondins de Bordeaux', 'Bordeaux'), c('oly', 'Olympiacos F.C.', 'Olympiacos'), c('sha', 'FC Shakhtar Donetsk', 'Shakhtar Donetsk'), c('zen', 'FC Zenit Saint Petersburg', 'Zenit'),
  c('rbs', 'FC Red Bull Salzburg', 'RB Salzburg'), c('bru', 'Club Brugge KV', 'Club Brugge'), { ...c('and', 'R.S.C. Anderlecht', 'Anderlecht'), qid: 'Q187528' }, c('spa', 'São Paulo FC', 'São Paulo'), { ...c('pal', 'Sociedade Esportiva Palmeiras', 'Palmeiras'), qid: 'Q80964' }, { ...c('cor', 'Sport Club Corinthians Paulista', 'Corinthians'), qid: 'Q35933' },
];
export const MORE_NATIONS = [
  n('gre', 'Greece', 'Greek'), n('ukr', 'Ukraine', 'Ukrainian'), n('rus', 'Russia', 'Russian'), n('cze', 'Czech Republic', 'Czech'), n('aut', 'Austria', 'Austrian'), n('hun', 'Hungary', 'Hungarian'), n('rou', 'Romania', 'Romanian'), n('bul', 'Bulgaria', 'Bulgarian'),
  n('bih', 'Bosnia and Herzegovina', 'Bosnian'), n('nir', 'Northern Ireland', 'Northern Irish'), n('isl', 'Iceland', 'Icelandic'), n('mli', 'Mali', 'Malian'), n('cod', 'DR Congo', 'DR Congo'), n('tun', 'Tunisia', 'Tunisian'), n('rsa', 'South Africa', 'South African', "South Africa men's national soccer team"),
  n('can', 'Canada', 'Canadian', "Canada men's national soccer team"), n('aus', 'Australia', 'Australian', "Australia men's national soccer team"), n('par', 'Paraguay', 'Paraguayan'), n('per', 'Peru', 'Peruvian'), n('ecu', 'Ecuador', 'Ecuadorian'), n('crc', 'Costa Rica', 'Costa Rican'),
  n('fin', 'Finland', 'Finnish'), n('svk', 'Slovakia', 'Slovak'), n('svn', 'Slovenia', 'Slovenian'), n('alb', 'Albania', 'Albanian'), n('geo', 'Georgia', 'Georgian'), n('mne', 'Montenegro', 'Montenegrin'), n('jam', 'Jamaica', 'Jamaican'), n('gui', 'Guinea', 'Guinean'), n('ksa', 'Saudi Arabia', 'Saudi'),
];
export const MORE_TOURNAMENTS = ['1990 FIFA World Cup', '1994 FIFA World Cup', '2026 FIFA World Cup', 'UEFA Euro 2000', 'UEFA Euro 2004', 'UEFA Euro 2008', 'UEFA Euro 2012', 'UEFA Euro 2016', '2019 Africa Cup of Nations'];
/** Only needed to know who has represented where: "a country with an international at Arsenal", "an African international". */
export const OTHER_NATIONS: Record<string, string> = Object.fromEntries([
  ...'Gabon,Togo,Burkina Faso,Cape Verde,Guinea-Bissau,Zimbabwe,Zambia,Kenya,Uganda,Angola,Benin,Congo,Liberia,Sierra Leone,Gambia,Mozambique,Equatorial Guinea,Madagascar,Mauritania,Libya,Sudan,Burundi,Rwanda,Tanzania,Namibia,Comoros,Central African Republic,Chad,Niger,Ethiopia,Malawi,Bolivia,Venezuela,Israel,North Macedonia,Armenia,Luxembourg,Cyprus,Estonia,Latvia,Lithuania,Belarus,Kazakhstan,Moldova,Azerbaijan,Faroe Islands,Malta,Kosovo,Iran,Iraq,China,Uzbekistan,Qatar,United Arab Emirates,Indonesia,Thailand,Trinidad and Tobago,Honduras,Panama,Haiti,Curaçao,Suriname,India,Vietnam,Syria,Jordan,Lebanon,Palestine,Oman,Bahrain,Kuwait,El Salvador,Guatemala,Cuba,Dominican Republic,Guyana,Grenada,Saint Kitts and Nevis,Antigua and Barbuda,Bermuda,Yugoslavia,Soviet Union,Czechoslovakia,East Germany,Serbia and Montenegro'.split(',').map((x) => [x, `${x} national football team`]),
  ['South Africa', 'South Africa national soccer team'], ['Philippines', 'Philippines national football team'], ['New Zealand', "New Zealand men's national football team"],
]);
