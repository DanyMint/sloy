export const planWords={
 day:['d','day','день'],week:['w','week','неделя'],
 quarter:['q','quarter','квартал'],year:['y','year','год']
};
const horizons=new Map(Object.entries(planWords).flatMap(([horizon,words])=>words.map(word=>[word,horizon])));
export const planHorizon=word=>horizons.get(word?.trim().toLocaleLowerCase('ru'));
