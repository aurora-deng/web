import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=8d89f246b703d393';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=8d89f246b703d393';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
