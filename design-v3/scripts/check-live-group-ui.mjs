import assert from 'node:assert/strict'
export async function checkLiveGroupUi({pages,accounts,origin,call,check,run,group,dm}){
  const [page,peer]=pages
  const [a,b]=accounts
  const base='http://127.0.0.1:4173/#/pages/'
  const go=async(p,route)=>{await p.goto(base+route);await p.reload()}
  const post=(p,path,action)=>Promise.all([p.waitForResponse(r=>r.url()===origin+'/api/v1/'+path&&r.request().method()==='POST',{timeout:25000}),action()])
  const failures=[]
  async function test(label,fn){
    try{await fn()}catch(error){failures.push(label);console.error('FAIL '+label+': '+error.message)}
  }
  await test('contacts navigation',async()=>{
    await go(page,'chat-contacts?mode=list')
    const friend=page.locator('.group-row').filter({hasText:b.username}).first()
    await friend.waitFor({state:'visible',timeout:15000})
    await friend.click()
    await page.getByText(b.username,{exact:true}).first().waitFor({state:'visible',timeout:15000})
    check('H5 actual friend list and profile navigation')
    await go(page,'chat-home')
    const conversation=page.locator('.chat-row').filter({hasText:b.username}).first()
    await conversation.waitFor({state:'visible',timeout:15000})
    await conversation.click()
    await page.getByText(dm,{exact:true}).first().waitFor({state:'visible',timeout:15000})
    check('H5 actual conversation list opens persisted private history')
  })
  await test('group list members and send',async()=>{
    await go(page,'chat-groups?mode=list')
    const row=page.locator('.group-row').filter({hasText:group.name}).first()
    await row.waitFor({state:'visible',timeout:15000})
    await row.click()
    await page.getByText('qa-group-'+run+'a',{exact:true}).first().waitFor({state:'visible',timeout:20000})
    await go(peer,'chat-single?group='+group.id)
    await peer.getByText('qa-group-'+run+'b',{exact:true}).first().waitFor({state:'visible',timeout:20000})
    const body='qa-group-h5-'+run
    await page.locator('.composer input').fill(body)
    const [sent]=await post(page,'groups/'+group.id+'/messages',()=>page.locator('.composer .send').click())
    assert.ok([200,201].includes(sent.status()),'group send HTTP '+sent.status())
    await peer.reload()
    await peer.getByText(body,{exact:true}).first().waitFor({state:'visible',timeout:20000})
    check('H5 actual group list, group message send and recipient history')
    await go(page,'chat-groups?mode=members&group='+group.id)
    for(const user of accounts) await page.locator('.group-row').filter({hasText:user.username}).first().waitFor({state:'visible',timeout:15000})
    check('H5 actual group member list')
  })
  await test('group create join approval UI',async()=>{
    await go(page,'chat-groups?mode=create')
    const name='QA UI '+run
    await page.locator('.fields input').first().fill(name)
    const [created]=await post(page,'groups',()=>page.locator('.save').click())
    assert.equal(created.status(),201)
    const record=await created.json()
    assert.ok(record.id)
    await go(peer,'chat-groups?mode=join')
    await peer.locator('.fields input').first().fill(record.id)
    const [applied]=await post(peer,'group-join-requests',()=>peer.locator('.save').click())
    assert.ok([200,201].includes(applied.status()))
    const requests=await call(a,'GET','group-join-requests')
    const req=requests.incoming.find(x=>x.group_id===record.id&&x.username===b.username)
    assert.ok(req)
    await go(page,'chat-groups?mode=approvals')
    const row=page.locator('.group-row').filter({hasText:name})
    await row.waitFor({state:'visible',timeout:15000})
    const [approved]=await post(page,'group-join-requests/'+req.id+'/response',()=>row.locator('.review-button').first().click())
    assert.equal(approved.status(),200)
    assert.ok((await call(b,'GET','groups')).groups.some(x=>x.id===record.id))
    check('H5 actual group creation, join application and approval')
  })
  assert.deepEqual(failures,[],'Available group and contact UI scenarios failed')
}
