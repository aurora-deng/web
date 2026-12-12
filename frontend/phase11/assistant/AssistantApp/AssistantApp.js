import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=e1e72cb8b0c27f60';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=e1e72cb8b0c27f60';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
