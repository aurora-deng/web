import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=d34fac66049c1e2b';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=d34fac66049c1e2b';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
