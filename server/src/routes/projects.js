import { Router } from 'express';
import * as c from '../controllers/projectController.js';

const router = Router();
router.param('id', c.validateId);

router.route('/').get(c.listProjects).post(c.createProject);
router.delete('/:id', c.deleteProject);
router.route('/:id/snapshots').get(c.listSnapshots).post(c.createSnapshot);
router.post('/:id/snapshots/:env/rollback/:version', c.rollback);
router.get('/:id/diff', c.diff);
router.post('/:id/ack', c.ack);
router.get('/:id/gate/:env', c.gate);
router.get('/:id/template', c.template);

export default router;
