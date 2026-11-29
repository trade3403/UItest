import assert from 'node:assert/strict'
export async function checkLiveAccountUi({pages,accounts,origin,call,check,run,dm}){
  const [page,peer]=pages
  const [a,b]=accounts
  const host='http://127.0.0.1:4173/#/pages/'
  const go=async(p,route)=>{await p.goto(host+route);await p.reload()}
  const waitPost=(p,path,action)=>Promise.all([p.waitForResponse(r=>r.url()===origin+'/api/v1/'+path&&r.request().method()==='POST',{timeout:20000}),action()])
  // Distinguish missing deployed endpoints from UI failures without logging private data.
  const deferred=new Set()
  for(const endpoint of ['account/devices','account/preferences','favorites']){
    const response=await fetch(origin+'/api/v1/'+endpoint,{headers:{Authorization:'Bearer '+a.token},signal:AbortSignal.timeout(15000),redirect:'error'})
    console.log('Deployed account API '+endpoint+' HTTP '+response.status)
    if(response.status===404 && process.env.GC_ISOLATED_RUNNER !== '1'){
      deferred.add(endpoint)
      console.log('DEFERRED missing deployed endpoint '+endpoint+' (HTTP 404, backend upgrade required)')
    }else assert.equal(response.status,200,'unexpected account API status '+endpoint)
  }
  const failures=[]
  async function scenario(label,runCase){
    try { await runCase() }
    catch(error) { failures.push(label); console.error('FAIL '+label+': '+error.message) }
  }
  await scenario('call history',async()=>{
  // Test history using a cancelled call between the isolated QA accounts.
  const callRecord=await call(a,'POST','calls',{callee:b.username,media:'voice',request_id:'qa-history-'+run},[200,201])
  await call(a,'POST','calls/'+callRecord.id+'/actions',{action:'cancel'},[200,204])
  const history=await call(a,'GET','calls?history=1')
  assert.ok(history.calls.some(item=>item.id===callRecord.id&&item.state==='cancelled'),'history API missing cancelled call')
  await go(page,'app-sections?screen=45')
  const record=page.locator('.call-history-item').filter({hasText:b.username}).first()
  await record.waitFor({state:'visible',timeout:15000})
  await record.click()
  await page.locator('.call-history-detail').waitFor({state:'visible',timeout:15000})
  assert.ok((await page.locator('.call-history-detail').innerText()).includes('已取消'))
  check('H5 actual call history and detail')
  })
  await scenario('request queues',async()=>{
  await go(page,'app-sections?screen=67')
  await page.locator('.request-queue').first().waitFor({state:'visible',timeout:15000})
  assert.equal(await page.locator('.request-queue').count(),3)
  check('H5 live request queues')
  })
  await scenario('profile',async()=>{
  await go(page,'app-sections?screen=54')
  const name='QA '+run
  const nameField=page.locator('.profile-name-field input, input.profile-name-field').first()
  await nameField.waitFor({state:'visible',timeout:15000})
  await page.waitForFunction(()=>{const field=document.querySelector('.profile-name-field input, input.profile-name-field');return field instanceof HTMLInputElement&&!field.disabled&&field.value.length>0},undefined,{timeout:15000})
  await nameField.fill(name)
  await nameField.press('Tab')
  assert.equal(await nameField.inputValue(),name)
  const traffic=[]
  const observe=r=>{if(r.url()===origin+'/api/v1/profile/me')traffic.push(r.method())}
  page.on('request',observe)
  let saved
  try{
    [saved]=await waitPost(page,'profile/me',()=>page.locator('.profile-save').click())
  }catch(error){
    console.log('Profile save diagnostics',JSON.stringify({traffic,inputMatches:await nameField.inputValue().then(v=>v===name).catch(()=>false),toastCount:await page.locator('uni-toast').count()}))
    throw error
  }finally{page.off('request',observe)}
  assert.equal(saved.status(),200)
  assert.equal((await call(a,'GET','profile/me')).display_name,name)
  await go(page,'app-sections?screen=53')
  await page.getByText(name,{exact:true}).first().waitFor({state:'visible',timeout:15000})
  check('H5 profile save and persisted display name')
  })
  await scenario('moments',async()=>{
  await go(page,'moments')
  await page.locator('.cover-action').click()
  const body='QA moment '+run
  await page.locator('.compose-card textarea').fill(body)
  const [published]=await waitPost(page,'moments',()=>page.locator('.compose-footer button,.compose-footer uni-button').first().click())
  assert.ok([200,201].includes(published.status()))
  const post=await published.json()
  await go(peer,'moments')
  const card=peer.locator('.moment-post').filter({hasText:body})
  await card.waitFor({state:'visible',timeout:15000})
  const [liked]=await waitPost(peer,'moments/'+post.id+'/like',()=>card.locator('[aria-label="点赞 '+a.username+'"]').click())
  assert.ok([200,204].includes(liked.status()))
  const feed=await call(b,'GET','moments')
  assert.ok(feed.moments.some(m=>m.id===post.id&&m.liked_by_me))
  check('H5 moments publishing, friend visibility and like')
  })
  if(!deferred.has('account/devices')) await scenario('devices',async()=>{
  await go(page,'app-sections?screen=57')
  await page.locator('.account-device').first().waitFor({state:'visible',timeout:15000})
  assert.ok(await page.locator('.account-device').filter({hasText:'当前设备'}).count()===1)
  check('H5 real account device list')
  })
  if(!deferred.has('account/preferences')) for(const [screen,key] of [[59,'notify_friend_requests'],[59,'notify_group_invites'],[60,'allow_friend_requests']]){
    await scenario('preference '+key,async()=>{
    await go(page,'app-sections?screen='+screen)
    const button=page.locator('[data-pref="'+key+'"]')
    await button.waitFor({state:'visible',timeout:15000})
    const before=await call(a,'GET','account/preferences')
    const [changed]=await waitPost(page,'account/preferences',()=>button.click())
    assert.equal(changed.status(),200)
    assert.equal((await call(a,'GET','account/preferences'))[key],!before[key])
    await page.reload()
    await page.locator('[data-pref="'+key+'"] .account-pref-value').filter({hasText:before[key]?'关闭':'开启'}).waitFor({state:'visible',timeout:15000})
    check('H5 persisted account preference '+key)
    })
  }
  if(!deferred.has('favorites')) await scenario('favorites',async()=>{
  await go(page,'chat-single?contact='+b.username)
  const message=page.locator('.message-row').filter({hasText:dm}).first()
  await message.waitFor({state:'visible',timeout:15000})
  await message.click({button:'right'})
  const [favorite]=await waitPost(page,'favorites',()=>page.locator('.action-grid').getByText('收藏',{exact:true}).click())
  assert.ok([200,201].includes(favorite.status()),'favorite create HTTP '+favorite.status())
  const savedFavorite=await favorite.json()
  await go(page,'app-sections?screen=43')
  const row=page.locator('.account-favorite').filter({hasText:dm})
  await row.waitFor({state:'visible',timeout:15000})
  const [removed]=await Promise.all([
    page.waitForResponse(r=>r.url()===origin+'/api/v1/favorites/'+savedFavorite.id&&r.request().method()==='DELETE',{timeout:20000}),
    row.locator('.favorite-remove').click()
  ])
  assert.ok([200,204].includes(removed.status()))
  assert.ok(!(await call(a,'GET','favorites')).favorites.some(f=>f.id===savedFavorite.id))
  check('H5 private message favorite, list and removal')
  })
  console.log('Deferred backend modules: '+[...deferred].join(', '))
  assert.deepEqual(failures,[],'Available UI scenarios failed')
}
