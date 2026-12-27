// Demo catalog: Figma signature products plus legacy sample SKUs retained for compatibility.
// Do not set CATALOG_APPROVED until menu, variants, ingredients and operations are verified.
export const menu = Object.freeze([
 {id:'classic',name:'Classic Boudin Balls',description:'A Cajun-style rice and pork filling, rolled and fried until crisp.',price:600,unit:'3 balls',category:'Boudin balls',tag:'The classic',art:'classic'},
 {id:'pepper',name:'Pepper Jack Boudin Balls',description:'A sample spicy, cheesy variation on the classic.',price:750,unit:'3 balls',category:'Boudin balls',tag:'A little heat',art:'pepper'},
 {id:'dozen',name:'Boudin Ball Party Pack',description:'A dozen classic boudin balls for sharing.',price:2200,unit:'12 balls',category:'Packs',tag:'For the table',art:'dozen'}
,
 // Figma node 15:5: names and displayed prices; solo is the displayed serving option.
 {id:'aceclassic',name:'The ACE Classic',description:'',price:500,unit:'Solo',category:'Signature Balls',tag:'Signature Boudin Balls'},
 {id:'bayoubites',name:'Bayou Bites',description:'',price:500,unit:'Solo',category:'Signature Balls',tag:'Signature Boudin Balls'},
 {id:'cajunknockouts',name:'Cajun Knockouts',description:'',price:500,unit:'Solo',category:'Signature Balls',tag:'Signature Boudin Balls'},
 {id:'scarletfire',name:'Scarlet Fire Chicken',description:'',price:500,unit:'Solo',category:'Signature Balls',tag:'Signature Boudin Balls'},
]);
