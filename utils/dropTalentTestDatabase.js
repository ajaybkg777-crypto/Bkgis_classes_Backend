export async function dropTalentTestDatabase(connection,name){
  if(!/^bkg_talent_test_[a-f0-9]{16}$/.test(name)||connection.name!==name||connection.readyState!==1)throw new Error('Refusing cleanup outside the isolated Talent test database');
  try{await connection.dropDatabase();}
  catch(error){
    if(![13,8000].includes(error.code)||!/not (?:allowed|authorized).*dropDatabase/i.test(error.message))throw error;
    // readWrite can drop its collections without needing the broader dbAdmin role.
    const collections=await connection.db.listCollections({},{nameOnly:true}).toArray();
    for(const {name:collection}of collections){try{await connection.db.collection(collection).drop();}catch(e){if(e.code!==26)throw e;}}
  }
}
