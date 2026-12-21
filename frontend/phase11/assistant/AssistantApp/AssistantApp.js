import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=4af1763e8245ea0e';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=4af1763e8245ea0e';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
