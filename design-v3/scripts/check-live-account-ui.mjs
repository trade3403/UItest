import assert from 'node:assert/strict'
export async function checkLiveAccountUi({pages,accounts,origin,call,check,run,dm}){
  const [page,peer]=pages
  const [a,b]=accounts
  const host='http://127.0.0.1:4173/#/pages/'
  const go=async(p,route)=>{await p.goto(host+route);await p.reload()}
  const waitPost=(p,path,action)=>Promise.all([p.waitForResponse(r=>r.url()===origin+'/api/v1/'+path&&r.request().method()==='POST',{timeout:20000}),action()])
  await go(page,'app-sections?screen=54')
  const name='QA '+run
  const nameField=page.locator('.edit-fields label').filter({hasText:'昵称'}).locator('input')
  await nameField.waitFor({state:'visible',timeout:15000})
  await nameField.fill(name)
  const [saved]=await waitPost(page,'profile/me',()=>page.getByText('保存到服务器',{exact:true}).click())
  assert.equal(saved.status(),200)
  assert.equal((await call(a,'GET','profile/me')).display_name,name)
  await go(page,'app-sections?screen=53')
  await page.getByText(name,{exact:true}).first().waitFor({state:'visible',timeout:15000})
  check('H5 profile save and persisted display name')
  await go(page,'moments')
  await page.locator('.new-moment').click()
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
  await go(page,'app-sections?screen=57')
  await page.locator('.account-device').first().waitFor({state:'visible',timeout:15000})
  assert.ok(await page.locator('.account-device').filter({hasText:'当前设备'}).count()===1)
  check('H5 real account device list')
  for(const [screen,key] of [[59,'notify_friend_requests'],[59,'notify_group_invites'],[60,'allow_friend_requests']]){
    await go(page,'app-sections?screen='+screen)
    const button=page.locator('[data-pref="'+key+'"]')
    await button.waitFor({state:'visible',timeout:15000})
    const before=await call(a,'GET','account/preferences')
    const [changed]=await waitPost(page,'account/preferences',()=>button.click())
    assert.equal(changed.status(),200)
    assert.equal((await call(a,'GET','account/preferences'))[key],!before[key])
    await page.reload()
    await page.locator('[data-pref="'+key+'"] .account-pref-value').getByText(before[key]?'关闭':'开启',{exact:true}).first().waitFor({state:'visible',timeout:15000}).catch(async()=>{
      assert.equal(await page.locator('[data-pref="'+key+'"] .account-pref-value').innerText(),before[key]?'关闭':'开启')
    })
    check('H5 persisted account preference '+key)
  }
  await go(page,'chat-single?contact='+b.username)
  const message=page.locator('.message-row').filter({hasText:dm}).first()
  await message.waitFor({state:'visible',timeout:15000})
  await message.click({button:'right'})
  const [favorite]=await waitPost(page,'favorites',()=>page.locator('.action-grid').getByText('收藏',{exact:true}).click())
  assert.ok([200,201].includes(favorite.status()))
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
}
