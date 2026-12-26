/* Bundled as a fixed script. No user-controlled strings enter this source. */
export const script = `
(function(){
  'use strict';
  const root=document.documentElement;
  root.classList.add('interactive');
  document.addEventListener('DOMContentLoaded',function(){
    const all=(node,sel)=>Array.from(node.querySelectorAll(sel));
    const cases=all(document,'[data-case]');
    const links=all(document,'[data-nav]');
    const select=document.getElementById('cases');
    const live=document.getElementById('live');
    const announce=(...words)=>{live.textContent=words.filter(Boolean).join(' · ')};
    const content=(node,sel)=>node.querySelector(sel)?.textContent?.trim();
    const visible=(items,active)=>{
      for(const item of items)item.dataset.active=String(item===active);
    };
    function showCase(i){
      const target=cases[i];
      if(!target)return;
      visible(cases,target);
      for(const link of links)link.setAttribute('aria-current',link===links[i]?'page':'false');
      if(select)select.value=String(i);
      announce(content(target,'h2'),content(target,'.intro'),content(target,'.retry-warning,.retry-summary'));
    }
    function choose(button){
      const kind=button.dataset.choice;
      const gesture=kind==='gesture';
      const parent=button.closest(gesture?'[data-case]':'[data-gesture]');
      if(!parent)return;
      const target=document.getElementById(button.getAttribute('aria-controls'));
      if(!target || !parent.contains(target))return;
      visible(all(parent,gesture?'[data-gesture]':'[data-trial]'),target);
      for(const item of all(parent,gesture?'.pick-gesture':'.pick-trial')){
        item.setAttribute('aria-pressed',String(item===button));
      }
      if(gesture)visible(all(parent,'[data-row]'),button.closest('[data-row]'));
      const sample=gesture?target.querySelector('[data-trial][data-active="true"]'):target;
      announce(button.textContent.trim(),sample&&content(sample,'.state'),
        sample&&content(sample,'.source h4'),sample&&content(sample,'.reasons'));
    }
    const activateLink=link=>{
      showCase(Number(link.dataset.nav));
      const box=document.getElementById('results').getBoundingClientRect();
      if(box.top<0)window.scrollTo(0,0);
    };
    for(const link of links){
      link.addEventListener('click',event=>{
        if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
        event.preventDefault();
        activateLink(link);
      });
    }
    select?.addEventListener('change',()=>showCase(Number(select.value)));
    document.getElementById('print').addEventListener('click',()=>window.print());
    const expandOnPrint=new Set();
    window.addEventListener('beforeprint',()=>{
      for(const item of all(document,'details[data-print-all]:not([open])')){
        expandOnPrint.add(item);
        item.open=true;
      }
    });
    window.addEventListener('afterprint',()=>{
      for(const item of expandOnPrint)item.open=false;
      expandOnPrint.clear();
    });
    document.addEventListener('click',event=>{
      const button=event.target.closest('[data-choice]') || event.target.closest('[data-row]')?.querySelector('button');
      if(!button)return;
      choose(button);
      if(button.dataset.choice==='gesture'&&window.innerWidth<700&&event.detail>0){
        const target=document.getElementById(button.getAttribute('aria-controls'));
        if(target.getBoundingClientRect().top>window.innerHeight-120)target.scrollIntoView({block:'nearest'});
      }
    });
    document.addEventListener('keydown',event=>{
      if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
      if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      const button=event.target.closest('[data-choice],[data-nav]');
      if(!button)return;
      const items=button.hasAttribute('data-nav')?links:
        button.dataset.choice==='gesture'?all(button.closest('[data-case]'),'.pick-gesture'):
        all(button.closest('[data-gesture]'),'.pick-trial');
      const step=['ArrowUp','ArrowLeft'].includes(event.key)?-1:1;
      const next=event.key==='Home'?items[0]:event.key==='End'?items[items.length-1]:
        items[(items.indexOf(button)+step+items.length)%items.length];
      if(!next)return;
      event.preventDefault();
      next.focus();
      if(next.hasAttribute('data-nav'))activateLink(next);
      else choose(next);
    });
    const initial=cases.findIndex(item=>'#'+item.id===window.location.hash);
    if(initial!==-1)showCase(initial);
  });
})();
`;
