"""The windows of this system against the real windows of the host."""
from playwright.sync_api import sync_playwright

from browser_fixture import served


def main():
    with served() as address:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            page = browser.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(address)
            page.add_style_tag(content=".ownership-modal-overlay{position:fixed;inset:0;display:grid;place-items:center;background:#0008}")
            result = page.evaluate(r"""async () => {
              const {openModal}=await import('/host.js');
              const {hostWindows,titleOf,closeControl}=await import('/tests/support/windows.js');
              const {itemEditor}=await import('/item-editor.js');
              const {createItemSheet}=await import('/model.js');
              const windows=await hostWindows(),system={api:{screen:windows.screen,signal:windows.signal},styles:windows.styles},open=title=>openModal(system,title);
              const opener=document.createElement('textarea');opener.value='Original selection';document.body.append(opener);opener.focus();opener.setSelectionRange(2,7);
              const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
              const escape=()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
              const modal=open('Autosave');
              if(titleOf(modal)!=='Autosave')throw Error('The window has no title');modal.rename('Renamed');if(titleOf(modal)!=='Renamed')throw Error('The title did not change');
              const input=document.createElement('input'),cancel=document.createElement('button');cancel.textContent='Cancel';modal.append(input,cancel);cancel.focus();await tick();
              if(document.activeElement!==cancel)throw Error('Default focus stole explicit Cancel');
              let release,saves=0;const writing=new Promise(resolve=>release=resolve);
              modal.beforeClose(()=>{saves++;return writing;});escape();closeControl(modal).click();
              const closing=modal.close();modal.close();if(saves!==1)throw Error('Close requests are not coalesced');
              if(!modal.isConnected)throw Error('Close lost autosave');
              release();await closing;await tick();
              if(modal.isConnected||document.activeElement!==opener||opener.selectionStart!==2||opener.selectionEnd!==7)throw Error('Focus or selection not restored');
              const failed=open('Retry'),notice=document.createElement('p'),draft=document.createElement('textarea');
              notice.setAttribute('role','alert');notice.hidden=true;draft.value='Retained draft';failed.append(notice,draft);let offline=true;
              failed.beforeClose(()=>offline?Promise.reject(Error('Offline')):Promise.resolve());
              await failed.close();if(!failed.isConnected||draft.value!=='Retained draft'||notice.hidden)throw Error('Failed flush discarded draft or hid error');
              offline=false;await failed.close();await tick();
              const parent=open('Parent'),parentInput=document.createElement('input');parent.append(parentInput);parentInput.focus();await tick();
              const child=open('Child'),childCancel=document.createElement('button');childCancel.textContent='Cancel';child.append(childCancel);childCancel.focus();await tick();escape();await tick();
              if(child.isConnected||!parent.isConnected||document.activeElement!==parentInput)throw Error('Escape did not close only the nested modal');
              escape();await tick();if(parent.isConnected)throw Error('Parent Escape did not close');
              const item=createItemSheet('equipment'),editor=itemEditor({doc:document,t:key=>key,type:'equipment',data:()=>item,name:()=> 'Custom item',canEdit:true,changed:(key,value)=>item[key]=value});
              const imageModal=open('Image edit');imageModal.append(editor);await tick();
              const url=editor.querySelector('[data-gws-item-field=img]');url.focus();url.value='/media/without-blur.png';url.dispatchEvent(new Event('input'));
              imageModal.beforeClose(()=>editor.validate()?Promise.resolve():Promise.reject(Error('invalid')));
              escape();await tick();if(imageModal.isConnected||item.img!=='/media/without-blur.png')throw Error('Escape lost the unblurred URL');
              const cancelled=open('Cancelled');cancelled.beforeClose(()=>new Promise(()=>{}));windows.stop();await tick();
              if(cancelled.isConnected||document.querySelector('dialog'))throw Error('Stopping the module left a window or created a dialog');
              if(windows.failures.length)throw windows.failures[0];
              return {hostWindows:true,title:true,escape:true,nested:true,autosave:true,retryDraft:true,focusSelection:true,imageCommit:true,noDialog:true};
            }""")
            print(result)
            assert not errors, errors
            browser.close()


if __name__ == "__main__":
    main()
